from __future__ import annotations

import asyncio
import html
import json
from pathlib import Path
import subprocess

import aiohttp


NODE_TRANSLATOR = Path(__file__).with_name("node_translate.mjs")


async def node_translate_batch(texts: list[str], source: str, target: str) -> list[str]:
    if not texts:
        return []
    def run() -> list[str]:
        payload = json.dumps({"texts": texts, "source": source, "target": target}, ensure_ascii=False).encode()
        timeout = max(20, min(180, len(texts) * 3))
        completed = subprocess.run(
            ["node", str(NODE_TRANSLATOR)],
            input=payload,
            capture_output=True,
            timeout=timeout,
            check=False,
        )
        if completed.returncode != 0:
            return [""] * len(texts)
        values = json.loads(completed.stdout.decode("utf-8"))
        if not isinstance(values, list):
            return [""] * len(texts)
        return [str(value).strip() for value in values[: len(texts)]] + [""] * max(0, len(texts) - len(values))

    try:
        return await asyncio.to_thread(run)
    except Exception:
        return [""] * len(texts)


async def free_translate(
    text: str,
    source: str,
    target: str,
    session: aiohttp.ClientSession | None = None,
    allow_node_fallback: bool = True,
) -> str:
    owns_session = session is None
    active_session = session or aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=12), trust_env=True)
    try:
        google_params = {"client": "gtx", "sl": source, "tl": target, "dt": "t", "q": text}
        try:
            async with active_session.get(
                "https://translate.googleapis.com/translate_a/single", params=google_params
            ) as response:
                if response.status == 200:
                    data = await response.json(content_type=None)
                    value = "".join(part[0] for part in (data[0] or []) if part and part[0]).strip()
                    if value:
                        return html.unescape(value)
        except Exception:
            pass

        memory_params = {"q": text, "langpair": f"{source}|{target}"}
        try:
            async with active_session.get(
                "https://api.mymemory.translated.net/get", params=memory_params
            ) as response:
                if response.status == 200:
                    data = await response.json()
                    value = data.get("responseData", {}).get("translatedText", "").strip()
                    return html.unescape(value)
        except Exception:
            pass
        if allow_node_fallback:
            return (await node_translate_batch([text], source, target))[0]
        return ""
    finally:
        if owns_session:
            await active_session.close()
