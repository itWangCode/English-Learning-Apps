from __future__ import annotations

import asyncio
import re
import shutil
import time
import uuid
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal
from urllib.parse import quote

import aiohttp
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import GENERATED_DIR, MAX_TEXT_LENGTH, UPLOAD_DIR, ensure_directories
from .document_parser import DocumentError, extract_text
from .tts_service import CURATED_VOICES, EMOTIONS, synthesize
from .translation_service import free_translate


@dataclass
class Job:
    id: str
    title: str
    status: str
    progress: int
    message: str
    created_at: float
    output_path: str | None = None
    output_format: str = "mp3"
    duration_seconds: int | None = None
    error: str | None = None
    task: asyncio.Task | None = None

    def public(self) -> dict:
        return {
            "id": self.id,
            "title": self.title,
            "status": self.status,
            "progress": self.progress,
            "message": self.message,
            "createdAt": self.created_at,
            "format": self.output_format,
            "durationSeconds": self.duration_seconds,
            "error": self.error,
            "downloadUrl": f"/api/jobs/{self.id}/audio" if self.status == "completed" else None,
            "subtitleUrl": f"/api/jobs/{self.id}/subtitles/srt" if self.status == "completed" else None,
            "packageUrl": f"/api/jobs/{self.id}/package" if self.status == "completed" else None,
        }


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_LENGTH)
    title: str = Field(default="未命名朗读", max_length=100)
    language: Literal["zh-CN", "zh-TW", "en-US", "en-GB"] = "zh-CN"
    voice: str = "zh-CN-XiaoxiaoNeural"
    emotion: str = "natural"
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    format: Literal["mp3", "wav", "mp4"] = "mp3"
    quality: Literal["standard", "high", "ultra"] = "high"
    subtitleMode: Literal["word", "sentence"] = "sentence"


class TranslationRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500)


jobs: dict[str, Job] = {}


def _safe_title(title: str) -> str:
    value = re.sub(r"[<>:\"/\\|?*\x00-\x1f]", " ", title).strip()
    return value[:80] or "语音朗读"


def _cleanup_old_files() -> None:
    cutoff = time.time() - 24 * 60 * 60
    for directory in GENERATED_DIR.iterdir():
        if directory.is_dir() and directory.stat().st_mtime < cutoff:
            shutil.rmtree(directory, ignore_errors=True)


@asynccontextmanager
async def lifespan(_: FastAPI):
    ensure_directories()
    await asyncio.to_thread(_cleanup_old_files)
    yield
    for job in jobs.values():
        if job.task and not job.task.done():
            job.task.cancel()


app = FastAPI(title="声流 API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5174",
        "http://127.0.0.1:5174",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok", "engine": "edge-neural"}


@app.get("/api/catalog")
async def catalog() -> dict:
    return {
        "voices": list(CURATED_VOICES),
        "emotions": [asdict(item) for item in EMOTIONS],
        "formats": ["mp3", "wav", "mp4"],
        "maxTextLength": MAX_TEXT_LENGTH,
    }


@app.get("/api/dictionary/{word}")
async def lookup_word(word: str) -> dict:
    normalized = word.strip()
    if not normalized or len(normalized) > 80 or not re.fullmatch(r"[A-Za-z][A-Za-z '\-]*", normalized):
        raise HTTPException(status_code=422, detail="请输入英文单词或短语")
    url = f"https://api.dictionaryapi.dev/api/v2/entries/en/{quote(normalized)}"
    try:
        timeout = aiohttp.ClientTimeout(total=8)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(url) as response:
                if response.status == 404:
                    raise HTTPException(status_code=404, detail="词典中暂未找到这个词")
                response.raise_for_status()
                data = await response.json()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail="在线词典暂不可用，可手动填写解释") from exc

    entry = data[0] if data else {}
    phonetic = entry.get("phonetic", "")
    if not phonetic:
        phonetic = next((item.get("text", "") for item in entry.get("phonetics", []) if item.get("text")), "")
    definitions: list[str] = []
    example = ""
    for meaning in entry.get("meanings", []):
        part = meaning.get("partOfSpeech", "")
        for definition in meaning.get("definitions", [])[:2]:
            value = definition.get("definition", "").strip()
            if value and len(definitions) < 4:
                definitions.append(f"{part}: {value}" if part else value)
            if not example and definition.get("example"):
                example = definition["example"].strip()
    translation = await free_translate(normalized, "en", "zh-CN")
    return {
        "word": entry.get("word", normalized),
        "phonetic": phonetic,
        "translation": translation,
        "meaning": "\n".join(definitions),
        "example": example,
    }


@app.post("/api/translate")
async def translate_text(payload: TranslationRequest) -> dict:
    value = payload.text.strip()
    has_chinese = bool(re.search(r"[\u3400-\u9fff]", value))
    source, target = ("zh-CN", "en") if has_chinese else ("en", "zh-CN")
    translation = await free_translate(value, source, target)
    if not translation:
        raise HTTPException(status_code=502, detail="自动翻译暂不可用，可稍后重试")
    return {"text": value, "translation": translation, "source": source, "target": target}


@app.post("/api/documents/extract")
async def parse_document(file: UploadFile = File(...)) -> dict:
    filename = file.filename or "document.txt"
    data = await file.read()
    temp_dir = UPLOAD_DIR / uuid.uuid4().hex
    temp_dir.mkdir(parents=True, exist_ok=True)
    try:
        text = await asyncio.to_thread(extract_text, filename, data, temp_dir)
    except DocumentError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=422, detail="文档解析失败，请检查文件是否损坏") from exc
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)
    return {
        "filename": filename,
        "title": Path(filename).stem,
        "text": text,
        "characters": len(text),
    }


async def _run_job(job: Job, payload: TTSRequest, job_dir: Path) -> None:
    def report(value: int, message: str) -> None:
        job.progress = value
        job.message = message

    try:
        job.status = "processing"
        report(4, "正在连接神经语音引擎")
        output, duration = await synthesize(
            text=payload.text,
            voice=payload.voice,
            emotion=payload.emotion,
            speed=payload.speed,
            output_format=payload.format,
            quality=payload.quality,
            title=job.title,
            subtitle_mode=payload.subtitleMode,
            job_dir=job_dir,
            progress=report,
        )
        job.output_path = str(output)
        job.duration_seconds = duration
        job.status = "completed"
        report(100, "转换完成")
    except asyncio.CancelledError:
        job.status = "cancelled"
        job.message = "任务已取消"
        shutil.rmtree(job_dir, ignore_errors=True)
        raise
    except Exception as exc:
        job.status = "failed"
        job.error = str(exc) or "语音生成失败"
        job.message = "转换失败"


@app.post("/api/tts", status_code=202)
async def create_tts(payload: TTSRequest) -> dict:
    if not payload.text.strip():
        raise HTTPException(status_code=422, detail="请输入需要朗读的文字")
    voice = next((item for item in CURATED_VOICES if item["id"] == payload.voice), None)
    if not voice:
        raise HTTPException(status_code=422, detail="所选音色不存在")
    if voice["language"] != payload.language:
        raise HTTPException(status_code=422, detail="音色与语言不匹配")
    if payload.emotion not in {item.id for item in EMOTIONS}:
        raise HTTPException(status_code=422, detail="所选情感不存在")

    job_id = uuid.uuid4().hex
    job_dir = GENERATED_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=False)
    job = Job(
        id=job_id,
        title=_safe_title(payload.title),
        status="queued",
        progress=0,
        message="任务已创建",
        created_at=time.time(),
        output_format=payload.format,
    )
    jobs[job_id] = job
    job.task = asyncio.create_task(_run_job(job, payload, job_dir))
    return job.public()


@app.get("/api/jobs/{job_id}")
async def get_job(job_id: str) -> dict:
    job = jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="任务不存在或已过期")
    return job.public()


@app.delete("/api/jobs/{job_id}")
async def cancel_job(job_id: str) -> dict:
    job = jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="任务不存在或已过期")
    if job.task and not job.task.done():
        job.task.cancel()
        return {"status": "cancelled"}
    return {"status": job.status}


@app.get("/api/jobs/{job_id}/audio")
async def download_audio(job_id: str) -> FileResponse:
    job = jobs.get(job_id)
    if not job or job.status != "completed" or not job.output_path:
        raise HTTPException(status_code=404, detail="音频尚未生成或已过期")
    path = Path(job.output_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="音频文件已过期")
    media_types = {"wav": "audio/wav", "mp3": "audio/mpeg", "mp4": "video/mp4"}
    return FileResponse(
        path,
        media_type=media_types[job.output_format],
        filename=f"{job.title}.{job.output_format}",
        content_disposition_type="attachment",
    )


@app.get("/api/jobs/{job_id}/subtitles/{subtitle_format}")
async def download_subtitles(job_id: str, subtitle_format: Literal["srt", "vtt"]) -> FileResponse:
    job = jobs.get(job_id)
    if not job or job.status != "completed" or not job.output_path:
        raise HTTPException(status_code=404, detail="字幕尚未生成或已过期")
    path = Path(job.output_path).parent / f"speech.{subtitle_format}"
    if not path.exists():
        raise HTTPException(status_code=404, detail="字幕文件已过期")
    media_type = "text/vtt" if subtitle_format == "vtt" else "application/x-subrip"
    return FileResponse(path, media_type=media_type, filename=f"{job.title}.{subtitle_format}")


@app.get("/api/jobs/{job_id}/package")
async def download_package(job_id: str) -> FileResponse:
    job = jobs.get(job_id)
    if not job or job.status != "completed" or not job.output_path:
        raise HTTPException(status_code=404, detail="字幕包尚未生成或已过期")
    path = Path(job.output_path).parent / "speech-with-subtitles.zip"
    if not path.exists():
        raise HTTPException(status_code=404, detail="字幕包已过期")
    return FileResponse(path, media_type="application/zip", filename=f"{job.title}-音频与字幕.zip")


frontend_dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
if frontend_dist.exists():
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="frontend")
