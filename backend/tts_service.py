from __future__ import annotations

import asyncio
import re
import shutil
import subprocess
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import aiohttp
import edge_tts
import imageio_ffmpeg
from mutagen.id3 import ID3, ID3NoHeaderError, SYLT, USLT

from .translation_service import free_translate, node_translate_batch


@dataclass(frozen=True)
class EmotionProfile:
    id: str
    name: str
    description: str
    rate: int
    pitch: int
    volume: int


@dataclass
class SubtitleCue:
    start: float
    end: float
    text: str
    translation: str = ""


EMOTIONS = (
    EmotionProfile("natural", "自然", "均衡清晰", 0, 0, 0),
    EmotionProfile("warm", "温暖", "亲切柔和", -4, 2, 1),
    EmotionProfile("cheerful", "欢快", "轻盈明亮", 8, 7, 3),
    EmotionProfile("excited", "激昂", "有力振奋", 14, 10, 7),
    EmotionProfile("gentle", "温柔", "细腻舒缓", -10, 4, -7),
    EmotionProfile("calm", "平静", "沉稳松弛", -12, -2, -3),
    EmotionProfile("story", "故事", "起伏从容", -6, 1, 2),
    EmotionProfile("serious", "严肃", "克制坚定", -9, -7, 3),
    EmotionProfile("sad", "悲伤", "低缓内敛", -15, -10, -8),
)
EMOTION_MAP = {item.id: item for item in EMOTIONS}

ENGLISH_CONNECTORS = {
    "and", "but", "or", "so", "because", "although", "though", "while",
    "whereas", "however", "therefore", "instead", "unless", "until", "yet",
}
ENGLISH_PREPOSITIONS = {
    "about", "above", "across", "after", "against", "along", "among", "around",
    "at", "before", "behind", "below", "beneath", "beside", "between", "beyond",
    "by", "during", "except", "for", "from", "in", "inside", "into", "near",
    "of", "on", "over", "through", "to", "toward", "under", "until", "with",
    "within", "without",
}

CURATED_VOICES = (
    {"id": "zh-CN-XiaoxiaoNeural", "name": "晓晓", "language": "zh-CN", "gender": "Female", "tone": "自然 / 故事"},
    {"id": "zh-CN-XiaoyiNeural", "name": "晓伊", "language": "zh-CN", "gender": "Female", "tone": "温柔 / 欢快"},
    {"id": "zh-CN-YunxiNeural", "name": "云希", "language": "zh-CN", "gender": "Male", "tone": "故事 / 温暖"},
    {"id": "zh-CN-YunjianNeural", "name": "云健", "language": "zh-CN", "gender": "Male", "tone": "激昂 / 严肃"},
    {"id": "zh-CN-YunyangNeural", "name": "云扬", "language": "zh-CN", "gender": "Male", "tone": "新闻 / 自然"},
    {"id": "zh-TW-HsiaoChenNeural", "name": "曉臻", "language": "zh-TW", "gender": "Female", "tone": "自然 / 温柔"},
    {"id": "zh-TW-HsiaoYuNeural", "name": "曉雨", "language": "zh-TW", "gender": "Female", "tone": "清新 / 自然"},
    {"id": "zh-TW-YunJheNeural", "name": "雲哲", "language": "zh-TW", "gender": "Male", "tone": "稳重 / 故事"},
    {"id": "en-US-JennyNeural", "name": "Jenny", "language": "en-US", "gender": "Female", "tone": "Natural / Cheerful"},
    {"id": "en-US-AvaNeural", "name": "Ava", "language": "en-US", "gender": "Female", "tone": "Clear / Warm"},
    {"id": "en-US-EmmaNeural", "name": "Emma", "language": "en-US", "gender": "Female", "tone": "Gentle / Story"},
    {"id": "en-US-AriaNeural", "name": "Aria", "language": "en-US", "gender": "Female", "tone": "Warm / Story"},
    {"id": "en-US-MichelleNeural", "name": "Michelle", "language": "en-US", "gender": "Female", "tone": "Calm / Natural"},
    {"id": "en-US-AnaNeural", "name": "Ana", "language": "en-US", "gender": "Female", "tone": "Bright / Friendly"},
    {"id": "en-US-AvaMultilingualNeural", "name": "Ava Multi", "language": "en-US", "gender": "Female", "tone": "Smooth / Multilingual"},
    {"id": "en-US-EmmaMultilingualNeural", "name": "Emma Multi", "language": "en-US", "gender": "Female", "tone": "Expressive / Multilingual"},
    {"id": "en-US-GuyNeural", "name": "Guy", "language": "en-US", "gender": "Male", "tone": "Natural / Serious"},
    {"id": "en-GB-SoniaNeural", "name": "Sonia", "language": "en-GB", "gender": "Female", "tone": "Elegant / Gentle"},
    {"id": "en-GB-LibbyNeural", "name": "Libby", "language": "en-GB", "gender": "Female", "tone": "Friendly / Clear"},
    {"id": "en-GB-MaisieNeural", "name": "Maisie", "language": "en-GB", "gender": "Female", "tone": "Bright / Youthful"},
    {"id": "en-GB-RyanNeural", "name": "Ryan", "language": "en-GB", "gender": "Male", "tone": "Clear / Serious"},
)


def split_text(text: str, max_chars: int = 2200) -> list[str]:
    normalized = re.sub(r"\n{3,}", "\n\n", text.strip())
    if len(normalized) <= max_chars:
        return [normalized]

    sentences = re.split(r"(?<=[。！？!?；;\.])\s*|\n+", normalized)
    chunks: list[str] = []
    current = ""
    for sentence in sentences:
        sentence = sentence.strip()
        if not sentence:
            continue
        while len(sentence) > max_chars:
            if current:
                chunks.append(current)
                current = ""
            split_at = sentence.rfind("，", 0, max_chars)
            if split_at < max_chars // 2:
                split_at = sentence.rfind(",", 0, max_chars)
            if split_at < max_chars // 2:
                split_at = max_chars
            chunks.append(sentence[: split_at + (split_at < len(sentence))].strip())
            sentence = sentence[split_at + (split_at < len(sentence)) :].strip()
        candidate = f"{current} {sentence}".strip()
        if current and len(candidate) > max_chars:
            chunks.append(current)
            current = sentence
        else:
            current = candidate
    if current:
        chunks.append(current)
    return chunks


def _percent(value: int) -> str:
    return f"{value:+d}%"


def _pitch(value: int) -> str:
    return f"{value:+d}Hz"


def _plan_silent_breaths(text: str, word_cues: list[SubtitleCue]) -> list[tuple[int, float, float]]:
    if not word_cues:
        return []

    lowered = text.lower()
    cursor = 0
    spans: list[tuple[int, int]] = []
    for cue in word_cues:
        needle = cue.text.strip().lower()
        position = lowered.find(needle, cursor) if needle else cursor
        if position < 0:
            position = cursor
        end = min(len(text), position + len(needle))
        spans.append((position, end))
        cursor = end

    plan: list[tuple[int, float, float]] = []
    words_since_breath = 0
    chinese_connectors = {"但是", "而且", "因为", "所以", "如果", "虽然", "同时", "然后", "或者", "以及"}
    for index, cue in enumerate(word_cues):
        words_since_breath += 1
        next_start = spans[index + 1][0] if index + 1 < len(spans) else len(text)
        between = text[spans[index][1] : next_start]
        next_word = word_cues[index + 1].text.strip().lower() if index + 1 < len(word_cues) else ""
        following_word = word_cues[index + 2].text.strip().lower() if index + 2 < len(word_cues) else ""
        is_tight_join = next_word in {"and", "or"} and following_word in {"more", "less", "also"}
        pause = 0.0
        if re.search(r"[。.!?！？]", between):
            pause = 0.42
        elif re.search(r"[，,、：:；;]", between):
            pause = 0.22
        elif index + 1 < len(word_cues) and (
            (next_word in ENGLISH_CONNECTORS and not is_tight_join and words_since_breath >= 8)
            or (next_word in ENGLISH_PREPOSITIONS and words_since_breath >= 8)
            or (next_word in chinese_connectors and words_since_breath >= 8)
            or words_since_breath >= 11
        ):
            pause = 0.34
        if pause:
            insert_at = word_cues[index + 1].start if index + 1 < len(word_cues) else cue.end
            plan.append((index, max(0.05, insert_at), pause))
            words_since_breath = 0
    return plan


def _group_word_cues(word_cues: list[SubtitleCue], source_is_chinese: bool) -> list[SubtitleCue]:
    groups: list[SubtitleCue] = []
    current: list[SubtitleCue] = []

    def flush() -> None:
        if not current:
            return
        separator = "" if source_is_chinese else " "
        groups.append(
            SubtitleCue(
                start=current[0].start,
                end=current[-1].end,
                text=separator.join(item.text for item in current),
            )
        )
        current.clear()

    for cue in word_cues:
        gap = cue.start - current[-1].end if current else 0
        text_length = sum(len(item.text) for item in current)
        if current and (gap >= 0.22 or len(current) >= 11 or text_length + len(cue.text) > 72):
            flush()
        current.append(cue)
    flush()

    for index, cue in enumerate(groups[:-1]):
        cue.end = max(cue.end, groups[index + 1].start - 0.03)
    return groups


def _run_ffmpeg(arguments: list[str], cwd: Path | None = None) -> None:
    executable = imageio_ffmpeg.get_ffmpeg_exe()
    completed = subprocess.run(
        [executable, "-hide_banner", "-loglevel", "error", "-y", *arguments],
        capture_output=True,
        text=True,
        check=False,
        cwd=cwd,
    )
    if completed.returncode != 0:
        raise RuntimeError(completed.stderr.strip() or "媒体处理失败")


def _insert_silent_breaths(source: Path, output: Path, plan: list[tuple[int, float, float]]) -> None:
    if not plan:
        shutil.copyfile(source, output)
        return

    duration = _probe_duration(source)
    filters: list[str] = []
    concat_labels: list[str] = []
    previous = 0.0
    part_index = 0

    def audio_segment(start: float, end: float | None, label: str, fade_in: bool, fade_out: bool) -> str:
        segment_duration = (end if end is not None else duration) - start
        fade_duration = min(0.10, max(0.02, segment_duration / 3))
        end_option = f":end={end:.4f}" if end is not None else ""
        chain = f"[0:a]atrim=start={start:.4f}{end_option},asetpts=PTS-STARTPTS"
        if fade_in:
            chain += f",afade=t=in:st=0:d={fade_duration:.3f}"
        if fade_out:
            fade_start = max(0.0, segment_duration - fade_duration)
            chain += f",afade=t=out:st={fade_start:.4f}:d={fade_duration:.3f}"
        return f"{chain}[{label}]"

    for _, insert_at, pause in plan:
        insert_at = min(max(insert_at, previous + 0.01), duration)
        if insert_at > previous + 0.005:
            filters.append(audio_segment(previous, insert_at, f"a{part_index}", previous > 0, True))
            concat_labels.append(f"[a{part_index}]")
            part_index += 1
        filters.append(f"anullsrc=r=24000:cl=mono:d={pause:.3f}[a{part_index}]")
        concat_labels.append(f"[a{part_index}]")
        part_index += 1
        previous = insert_at
    if previous < duration:
        filters.append(audio_segment(previous, None, f"a{part_index}", previous > 0, False))
        concat_labels.append(f"[a{part_index}]")
    filters.append(f"{''.join(concat_labels)}concat=n={len(concat_labels)}:v=0:a=1[out]")
    _run_ffmpeg(
        [
            "-i", str(source), "-filter_complex", ";".join(filters), "-map", "[out]",
            "-ar", "24000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k", str(output),
        ]
    )


def _probe_duration(path: Path) -> float:
    executable = imageio_ffmpeg.get_ffmpeg_exe()
    completed = subprocess.run(
        [executable, "-hide_banner", "-i", str(path)],
        capture_output=True,
        text=True,
        check=False,
    )
    match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", completed.stderr)
    if not match:
        return 0.0
    hours, minutes, seconds = match.groups()
    return int(hours) * 3600 + int(minutes) * 60 + float(seconds)


def _concat_chunks(chunk_paths: list[Path], output_path: Path) -> None:
    if len(chunk_paths) == 1:
        shutil.copyfile(chunk_paths[0], output_path)
        return
    list_path = output_path.parent / "chunks.txt"
    rows = [f"file '{path.as_posix().replace(chr(39), chr(39) * 2)}'" for path in chunk_paths]
    list_path.write_text("\n".join(rows), encoding="utf-8")
    _run_ffmpeg(["-f", "concat", "-safe", "0", "-i", str(list_path), "-c", "copy", str(output_path)])


def _export_audio(source: Path, output: Path, output_format: str, quality: str) -> None:
    if output_format == "wav":
        _run_ffmpeg(["-i", str(source), "-vn", "-c:a", "pcm_s24le", str(output)])
        return
    bitrates = {"standard": "128k", "high": "192k", "ultra": "320k"}
    bitrate = bitrates.get(quality, "192k")
    _run_ffmpeg(
        [
            "-i",
            str(source),
            "-vn",
            "-ar",
            "48000",
            "-ac",
            "1",
            "-c:a",
            "libmp3lame",
            "-b:a",
            bitrate,
            str(output),
        ]
    )


def _format_timestamp(seconds: float, separator: str) -> str:
    millis = max(0, round(seconds * 1000))
    hours, remainder = divmod(millis, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    secs, millis = divmod(remainder, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}{separator}{millis:03d}"


def _write_subtitles(cues: list[SubtitleCue], job_dir: Path) -> tuple[Path, Path]:
    srt_path = job_dir / "speech.srt"
    vtt_path = job_dir / "speech.vtt"
    srt_blocks: list[str] = []
    vtt_blocks = ["WEBVTT", ""]
    for index, cue in enumerate(cues, start=1):
        content = cue.text if not cue.translation else f"{cue.text}\n{cue.translation}"
        srt_blocks.append(
            f"{index}\n{_format_timestamp(cue.start, ',')} --> {_format_timestamp(cue.end, ',')}\n{content}"
        )
        vtt_blocks.append(
            f"{_format_timestamp(cue.start, '.')} --> {_format_timestamp(cue.end, '.')}\n{content}\n"
        )
    srt_path.write_text("\n\n".join(srt_blocks) + "\n", encoding="utf-8-sig")
    vtt_path.write_text("\n".join(vtt_blocks), encoding="utf-8")
    return srt_path, vtt_path


async def _translate_cues(cues: list[SubtitleCue], source_is_chinese: bool) -> None:
    source, target = ("zh-CN", "en") if source_is_chinese else ("en", "zh-CN")
    semaphore = asyncio.Semaphore(4)
    timeout = aiohttp.ClientTimeout(total=15)
    async with aiohttp.ClientSession(timeout=timeout, trust_env=True) as session:
        async def translate(value: str) -> str:
            async with semaphore:
                parts = split_text(value, max_chars=420)
                translated: list[str] = []
                for part in parts:
                    result = await free_translate(
                        part, source, target, session=session, allow_node_fallback=False
                    )
                    if result:
                        translated.append(result)
                return " ".join(translated)

        unique_texts = list(dict.fromkeys(cue.text for cue in cues))
        translations = await asyncio.gather(*(translate(value) for value in unique_texts))
        missing_indices = [index for index, value in enumerate(translations) if not value]
        if missing_indices:
            missing_texts = [unique_texts[index] for index in missing_indices]
            fallback_values = await node_translate_batch(missing_texts, source, target)
            for index, value in zip(missing_indices, fallback_values):
                translations[index] = value
        translation_map = dict(zip(unique_texts, translations))
        for cue in cues:
            cue.translation = translation_map.get(cue.text, "")


def _embed_mp3_subtitles(output: Path, cues: list[SubtitleCue], source_is_chinese: bool) -> None:
    try:
        tags = ID3(output)
    except ID3NoHeaderError:
        tags = ID3()
    language = "zho" if source_is_chinese else "eng"
    transcript = "\n".join(
        cue.text if not cue.translation else f"{cue.text}\n{cue.translation}" for cue in cues
    )
    synced = [
        (
            cue.text if not cue.translation else f"{cue.text}\n{cue.translation}",
            round(cue.start * 1000),
        )
        for cue in cues
    ]
    tags.delall("USLT")
    tags.delall("SYLT")
    tags.add(USLT(encoding=1, lang=language, desc="Voxora bilingual transcript", text=transcript))
    tags.add(SYLT(encoding=1, lang=language, format=2, type=1, desc="Voxora bilingual subtitles", text=synced))
    tags.save(output, v2_version=3)


def _export_video(source: Path, output: Path, job_dir: Path) -> None:
    subtitle_filter = (
        "subtitles=speech.srt:force_style='FontName=Microsoft YaHei,FontSize=16,"
        "PrimaryColour=&H00FFFFFF,OutlineColour=&H90000000,BorderStyle=1,"
        "Outline=2,Shadow=0,MarginL=110,MarginR=110,MarginV=68,Alignment=2,WrapStyle=2'"
    )
    _run_ffmpeg(
        [
            "-f", "lavfi", "-i", "color=c=0x172723:s=1920x1080:r=30",
            "-i", str(source),
            "-vf", subtitle_filter,
            "-map", "0:v", "-map", "1:a",
            "-c:v", "libx264", "-preset", "fast", "-crf", "20",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
            "-shortest", "-movflags", "+faststart", str(output),
        ],
        cwd=job_dir,
    )


def _create_package(
    *, output: Path, srt_path: Path, vtt_path: Path, package_path: Path, title: str
) -> None:
    with zipfile.ZipFile(package_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.write(output, arcname=f"{title}{output.suffix}")
        archive.write(srt_path, arcname=f"{title}.srt")
        archive.write(vtt_path, arcname=f"{title}.vtt")


async def synthesize(
    *,
    text: str,
    voice: str,
    emotion: str,
    speed: float,
    output_format: str,
    quality: str,
    title: str,
    subtitle_mode: str,
    job_dir: Path,
    progress: Callable[[int, str], None],
) -> tuple[Path, int]:
    profile = EMOTION_MAP.get(emotion, EMOTION_MAP["natural"])
    speed_rate = round((speed - 1) * 100)
    rate = max(-70, min(100, speed_rate + profile.rate))
    pitch = max(-40, min(40, profile.pitch))
    volume = max(-50, min(50, profile.volume))
    chunks = split_text(text)
    chunk_paths: list[Path] = []
    cues: list[SubtitleCue] = []
    elapsed_seconds = 0.0

    for index, chunk in enumerate(chunks):
        raw_path = job_dir / f"raw-{index:04d}.mp3"
        chunk_path = job_dir / f"part-{index:04d}.mp3"
        boundary_type = "WordBoundary"
        communicator = edge_tts.Communicate(
            chunk,
            voice,
            rate=_percent(rate),
            pitch=_pitch(pitch),
            volume=_percent(volume),
            boundary=boundary_type,
        )
        boundaries: list[dict] = []
        with raw_path.open("wb") as audio_file:
            async for message in communicator.stream():
                if message["type"] == "audio":
                    audio_file.write(message["data"])
                elif message["type"] == boundary_type:
                    boundaries.append(message)
        raw_word_cues: list[SubtitleCue] = []
        for message in boundaries:
            start = float(message["offset"]) / 10_000_000
            end = start + float(message["duration"]) / 10_000_000
            value = re.sub(r"\s+", " ", str(message["text"])).strip()
            if value:
                raw_word_cues.append(SubtitleCue(start=start, end=max(start + 0.2, end), text=value))
        breath_plan = _plan_silent_breaths(chunk, raw_word_cues)
        try:
            await asyncio.to_thread(_insert_silent_breaths, raw_path, chunk_path, breath_plan)
        finally:
            raw_path.unlink(missing_ok=True)
        chunk_paths.append(chunk_path)
        chunk_duration = await asyncio.to_thread(_probe_duration, chunk_path)
        chunk_cues: list[SubtitleCue] = []
        for cue_index, cue in enumerate(raw_word_cues):
            pause_before = sum(pause for after_index, _, pause in breath_plan if after_index < cue_index)
            chunk_cues.append(
                SubtitleCue(
                    start=elapsed_seconds + cue.start + pause_before,
                    end=elapsed_seconds + cue.end + pause_before,
                    text=cue.text,
                )
            )
        if subtitle_mode == "word":
            cues.extend(chunk_cues)
        else:
            cues.extend(_group_word_cues(chunk_cues, source_is_chinese=voice.startswith("zh-")))
        if not chunk_cues:
            cues.append(SubtitleCue(start=elapsed_seconds, end=elapsed_seconds + chunk_duration, text=chunk))
        elapsed_seconds += chunk_duration
        percent = 8 + round(((index + 1) / len(chunks)) * 62)
        progress(percent, f"正在合成第 {index + 1}/{len(chunks)} 段")
        await asyncio.sleep(0)

    merged = job_dir / "merged.mp3"
    progress(74, "正在合并音频")
    await asyncio.to_thread(_concat_chunks, chunk_paths, merged)

    progress(80, "正在生成中英双语字幕")
    await _translate_cues(cues, source_is_chinese=voice.startswith("zh-"))
    srt_path, vtt_path = await asyncio.to_thread(_write_subtitles, cues, job_dir)

    suffix = "mp4" if output_format == "mp4" else "wav" if output_format == "wav" else "mp3"
    output = job_dir / f"speech.{suffix}"
    progress(90, "正在生成下载文件")
    if output_format == "mp4":
        await asyncio.to_thread(_export_video, merged, output, job_dir)
    else:
        await asyncio.to_thread(_export_audio, merged, output, output_format, quality)
        if output_format == "mp3":
            await asyncio.to_thread(_embed_mp3_subtitles, output, cues, voice.startswith("zh-"))

    progress(97, "正在打包音频与字幕")
    package_path = job_dir / "speech-with-subtitles.zip"
    await asyncio.to_thread(
        _create_package,
        output=output,
        srt_path=srt_path,
        vtt_path=vtt_path,
        package_path=package_path,
        title=title,
    )
    for path in [*chunk_paths, merged, job_dir / "chunks.txt"]:
        if path != output:
            path.unlink(missing_ok=True)
    duration_seconds = max(1, round(elapsed_seconds))
    return output, duration_seconds
