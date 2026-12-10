"""作品の動画の作り方・新しいカットの長さ、カットの作り方の上書き、静止画の複製、
書き出し前の確認、シーンの未生成カットを順に作る処理。"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from chotto_sashie_api import main
from chotto_sashie_api.database import Database
from chotto_sashie_api.exporting import concat_videos
from chotto_sashie_api.schemas import ShotGenerateResult
from chotto_sashie_api.schemas import StillImageCharacterSpec
from chotto_sashie_api.shots import ShotRepository
from chotto_sashie_api.still_image_characters import StillImageCharacterRepository
from chotto_sashie_shared.jobs import JobCreate, JobRepository, JobTransition


@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    database = Database(tmp_path / "video-api.sqlite3")
    monkeypatch.setattr(main, "database", database)
    monkeypatch.setattr(main, "jobs", JobRepository(database))
    monkeypatch.setattr(main.settings, "data_dir", tmp_path / "app-data")
    with TestClient(main.app) as test_client:
        yield test_client


def _project(client: TestClient, **settings: object) -> dict:
    return client.post("/api/v1/projects", json={"name": "作品", **settings}).json()


def _still_image(client: TestClient, project_id: str, name: str = "教室") -> dict:
    return client.post(f"/api/v1/projects/{project_id}/still-images", json={"name": name}).json()


def _shot(client: TestClient, still_image_id: str, **fields: object) -> dict:
    return client.post(f"/api/v1/still-images/{still_image_id}/shots", json=fields).json()


# --- 作品の動画の作り方と、新しいカットの長さ ---


def test_project_keeps_video_engine_and_new_shot_length(client: TestClient) -> None:
    project = _project(client)
    assert (project["video_engine"], project["shot_duration_seconds"]) == ("wan22", 5.0)

    updated = client.patch(
        f"/api/v1/projects/{project['id']}",
        json={"video_engine": "minimax_h3", "shot_duration_seconds": 3.5},
    ).json()
    assert (updated["video_engine"], updated["shot_duration_seconds"]) == ("minimax_h3", 3.5)


def test_project_rejects_a_shot_length_out_of_range(client: TestClient) -> None:
    project = _project(client)
    for seconds in (0, 31):
        response = client.patch(
            f"/api/v1/projects/{project['id']}", json={"shot_duration_seconds": seconds}
        )
        assert response.status_code == 422


def test_new_shot_starts_with_the_project_length_unless_given(client: TestClient) -> None:
    project = _project(client, shot_duration_seconds=3)
    still_image = _still_image(client, project["id"])

    assert _shot(client, still_image["id"])["duration_seconds"] == 3.0
    assert _shot(client, still_image["id"], duration_seconds=7)["duration_seconds"] == 7.0


def test_shot_follows_the_project_engine_until_overridden(client: TestClient) -> None:
    project = _project(client, video_engine="minimax_h3")
    still_image = _still_image(client, project["id"])
    shot = _shot(client, still_image["id"])
    assert (shot["video_engine"], shot["engine"]) == ("", "minimax_h3")

    # このカットだけ変える。
    shot = client.patch(f"/api/v1/shots/{shot['id']}", json={"video_engine": "wan22"}).json()
    assert (shot["video_engine"], shot["engine"]) == ("wan22", "wan22")

    # 作品の作り方を変えても、変えたカットはそのまま。
    client.patch(f"/api/v1/projects/{project['id']}", json={"video_engine": "wan22"})
    client.patch(f"/api/v1/projects/{project['id']}", json={"video_engine": "minimax_h3"})
    assert client.get(f"/api/v1/shots/{shot['id']}").json()["engine"] == "wan22"

    # 空に戻すと作品に従う。
    shot = client.patch(f"/api/v1/shots/{shot['id']}", json={"video_engine": ""}).json()
    assert (shot["video_engine"], shot["engine"]) == ("", "minimax_h3")


def test_shot_length_can_be_changed_without_beats(client: TestClient) -> None:
    project = _project(client)
    shot = _shot(client, _still_image(client, project["id"])["id"])

    updated = client.patch(f"/api/v1/shots/{shot['id']}", json={"duration_seconds": 2.5}).json()
    assert (updated["duration_seconds"], updated["total_seconds"]) == (2.5, 2.5)


# --- 静止画の複製 ---


def test_duplicate_still_image_goes_right_after_the_original(client: TestClient) -> None:
    project = _project(client)
    first = _still_image(client, project["id"], "教室")
    _still_image(client, project["id"], "廊下")
    _shot(client, first["id"])

    response = client.post(f"/api/v1/still-images/{first['id']}/duplicate")
    assert response.status_code == 201
    copy = response.json()
    assert (copy["name"], copy["ordinal"]) == ("教室（複製）", 2)
    # 画像とカットは引き継がない。
    assert copy["has_image"] is False
    assert copy["shot_count"] == 0

    listed = client.get(f"/api/v1/projects/{project['id']}/still-images").json()
    assert [(item["ordinal"], item["name"]) for item in listed] == [
        (1, "教室"),
        (2, "教室（複製）"),
        (3, "廊下"),
    ]


def test_duplicate_still_image_keeps_people_and_their_directions(client: TestClient) -> None:
    project = _project(client)
    character = client.post(
        f"/api/v1/projects/{project['id']}/characters", json={"name": "ミナ"}
    ).json()
    original = client.post(
        f"/api/v1/projects/{project['id']}/still-images",
        json={"name": "朝", "character_ids": [character["id"]]},
    ).json()
    characters = StillImageCharacterRepository(main.database)
    characters.upsert(
        original["id"], character["id"], StillImageCharacterSpec(expression="笑顔"), None
    )

    copy = client.post(f"/api/v1/still-images/{original['id']}/duplicate").json()

    assert copy["character_ids"] == [character["id"]]
    record = characters.get(copy["id"], character["id"])
    assert record is not None
    assert json.loads(record.spec_json)["expression"] == "笑顔"


def test_duplicate_missing_still_image_returns_404(client: TestClient) -> None:
    assert client.post("/api/v1/still-images/nope/duplicate").status_code == 404


# --- 書き出し前の確認 ---


def test_export_status_lists_shots_without_video(client: TestClient, tmp_path: Path) -> None:
    project = _project(client)
    first = _still_image(client, project["id"], "教室")
    second = _still_image(client, project["id"], "")
    done = _shot(client, first["id"])
    _shot(client, first["id"])
    _shot(client, second["id"])
    video = tmp_path / "cut.mp4"
    video.write_bytes(b"video")
    ShotRepository(main.database).set_output_video(done["id"], video)

    status = client.get(f"/api/v1/projects/{project['id']}/export").json()

    assert [
        (item["still_image_ordinal"], item["still_image_name"], item["shot_ordinal"])
        for item in status["missing_shots"]
    ] == [(1, "教室", 2), (2, "", 1)]
    assert status["outdated"] is False


def test_export_status_tells_when_a_cut_was_remade_after_export(
    client: TestClient, tmp_path: Path
) -> None:
    project = _project(client)
    shot = _shot(client, _still_image(client, project["id"])["id"])
    video = tmp_path / "cut.mp4"
    video.write_bytes(b"video")
    ShotRepository(main.database).set_output_video(shot["id"], video)
    exported = main.project_export_path(main.settings.data_dir, project["id"])
    exported.parent.mkdir(parents=True, exist_ok=True)
    exported.write_bytes(b"exported")
    past = time.time() - 60
    os.utime(exported, (past, past))

    assert client.get(f"/api/v1/projects/{project['id']}/export").json()["outdated"] is True

    os.utime(exported, None)
    os.utime(video, (past, past))
    assert client.get(f"/api/v1/projects/{project['id']}/export").json()["outdated"] is False


# --- 作り方を混ぜた作品の書き出し ---

_FFMPEG = shutil.which("ffmpeg")
needs_ffmpeg = pytest.mark.skipif(_FFMPEG is None, reason="ffmpeg が無い環境では実際の結合を試せない")


def _real_ffmpeg(*arguments: str) -> None:
    subprocess.run([_FFMPEG, "-y", "-v", "error", *arguments], check=True, capture_output=True)


def _audio_seconds(video: Path) -> float:
    ffprobe = shutil.which("ffprobe")
    assert ffprobe is not None
    result = subprocess.run(
        [ffprobe, "-v", "error", "-select_streams", "a", "-show_entries", "stream=duration",
         "-of", "csv=p=0", str(video)],
        check=True,
        capture_output=True,
    )
    return float(result.stdout.strip())


@needs_ffmpeg
@pytest.mark.skipif(shutil.which("ffprobe") is None, reason="音声の長さを確かめるのに ffprobe を使う")
def test_mixed_cuts_keep_the_audio_with_silence_for_silent_cuts(tmp_path: Path) -> None:
    """音声の無いカットが混ざっても、音声付きのカットの音は消さない。無音のカットの間は無音で埋める。"""
    silent = tmp_path / "無音 カット.mp4"
    _real_ffmpeg("-f", "lavfi", "-i", "color=c=white:s=320x180:r=16:d=1", "-c:v", "mpeg4", str(silent))
    voiced = tmp_path / "音声 カット.mp4"
    _real_ffmpeg(
        "-f", "lavfi", "-i", "color=c=white:s=320x180:r=24:d=1",
        "-f", "lavfi", "-i", "sine=d=1:sample_rate=44100",
        "-c:v", "mpeg4", "-c:a", "aac", "-shortest", str(voiced),
    )
    output = tmp_path / "書き出し.mp4"

    audio_included = concat_videos(_FFMPEG, [silent, voiced, silent], output, 24.0)

    assert audio_included is True
    # 音声は3本ぶんの長さ（無音のカットの間も途切れない）。
    assert _audio_seconds(output) == pytest.approx(3.0, abs=0.15)


@needs_ffmpeg
def test_all_silent_cuts_are_joined_without_audio(tmp_path: Path) -> None:
    silent = tmp_path / "cut.mp4"
    _real_ffmpeg("-f", "lavfi", "-i", "color=c=white:s=320x180:r=16:d=0.5", "-c:v", "mpeg4", str(silent))

    assert concat_videos(_FFMPEG, [silent, silent], tmp_path / "out.mp4", 16.0) is False


# --- シーンの未生成カットを順に作る ---


def _install_fake_shot_video(monkeypatch: pytest.MonkeyPatch, fail_at: int | None = None) -> list:
    """カット1本の生成を、ComfyUI を使わずに少し待って終わる処理へ差し替える。"""
    started: list[tuple[str, str]] = []

    async def fake(shot_id: str, request) -> ShotGenerateResult:  # noqa: ANN001
        job = main.jobs.create(JobCreate(kind="generation.video.shot"))
        started.append((shot_id, request.engine))
        number = len(started)

        async def finish() -> None:
            await asyncio.sleep(0.01)
            main.jobs.transition(job.id, JobTransition(state="preparing"))
            main.jobs.transition(job.id, JobTransition(state="running", progress=0.5))
            await asyncio.sleep(0.01)
            if number == fail_at:
                main.jobs.transition(job.id, JobTransition(state="failed", message="VRAMが足りません"))
            else:
                main.jobs.transition(job.id, JobTransition(state="completed"))

        asyncio.get_running_loop().create_task(finish())
        return ShotGenerateResult(shot=ShotRepository(main.database).get(shot_id), job_id=job.id)

    monkeypatch.setattr(main, "_start_shot_video", fake)
    monkeypatch.setattr(main, "_scene_video_block_reason", lambda shot: "")
    return started


def _run_scene(shot_ids: list[str], still_image_id: str) -> str:
    job = main.jobs.create(
        JobCreate(kind=main.SCENE_VIDEO_JOB_KIND, payload={"still_image_id": still_image_id})
    )
    asyncio.run(main._run_scene_pending_videos(job.id, shot_ids, poll_seconds=0.005))
    return job.id


def test_scene_shots_are_made_one_after_another(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    project = _project(client, video_engine="minimax_h3")
    still_image = _still_image(client, project["id"])
    shots = [_shot(client, still_image["id"]) for _ in range(3)]
    client.patch(f"/api/v1/shots/{shots[1]['id']}", json={"video_engine": "wan22"})
    started = _install_fake_shot_video(monkeypatch)

    job_id = _run_scene([shot["id"] for shot in shots], still_image["id"])

    job = main.jobs.get(job_id)
    assert job.state == "completed"
    # 並び順に、カットごとの作り方で作る。
    assert started == [
        (shots[0]["id"], "minimax_h3"),
        (shots[1]["id"], "wan22"),
        (shots[2]["id"], "minimax_h3"),
    ]


def test_scene_shots_stop_at_the_first_failure(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    project = _project(client)
    still_image = _still_image(client, project["id"])
    shots = [_shot(client, still_image["id"]) for _ in range(3)]
    started = _install_fake_shot_video(monkeypatch, fail_at=2)

    job_id = _run_scene([shot["id"] for shot in shots], still_image["id"])

    job = main.jobs.get(job_id)
    assert job.state == "failed"
    assert job.message == "カット #2（2/3）を作れませんでした: VRAMが足りません"
    # 後ろのカットは前のカットの続きから始めたいので、飛ばして先へ進まない。
    assert len(started) == 2


def test_generate_pending_refuses_when_nothing_is_left(client: TestClient, tmp_path: Path) -> None:
    project = _project(client)
    still_image = _still_image(client, project["id"])
    shot = _shot(client, still_image["id"])
    video = tmp_path / "cut.mp4"
    video.write_bytes(b"video")
    ShotRepository(main.database).set_output_video(shot["id"], video)

    response = client.post(f"/api/v1/still-images/{still_image['id']}/shots/generate-pending")
    assert response.status_code == 409
    assert response.json()["detail"] == "動画の無いカットはありません"


def test_generate_pending_tells_why_the_first_shot_cannot_start(client: TestClient) -> None:
    project = _project(client)
    still_image = _still_image(client, project["id"])
    _shot(client, still_image["id"])

    response = client.post(f"/api/v1/still-images/{still_image['id']}/shots/generate-pending")

    # 静止画を合成していないので、起点が無い。
    assert response.status_code == 409
    assert response.json()["detail"].startswith("カット #1: ")
    status = client.get(f"/api/v1/still-images/{still_image['id']}/shots/generate-pending")
    assert status.json() == {"job_id": None}
