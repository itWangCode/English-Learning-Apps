from __future__ import annotations

import re
from io import BytesIO
from pathlib import Path

from bs4 import BeautifulSoup
from docx import Document
from ebooklib import epub
from ebooklib import ITEM_DOCUMENT
from pypdf import PdfReader
from striprtf.striprtf import rtf_to_text

from .config import ALLOWED_EXTENSIONS, MAX_UPLOAD_BYTES


class DocumentError(ValueError):
    pass


def _decode_text(data: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "gb18030", "big5", "utf-16"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise DocumentError("无法识别文本编码，请将文件保存为 UTF-8 后重试")


def _clean_text(text: str) -> str:
    text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _extract_docx(data: bytes) -> str:
    document = Document(BytesIO(data))
    blocks: list[str] = []
    for paragraph in document.paragraphs:
        value = paragraph.text.strip()
        if value:
            blocks.append(value)
    for table in document.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if cells:
                blocks.append("，".join(cells))
    return "\n".join(blocks)


def _extract_pdf(data: bytes) -> str:
    try:
        reader = PdfReader(BytesIO(data))
        return "\n\n".join(page.extract_text() or "" for page in reader.pages)
    except Exception as exc:
        raise DocumentError("PDF 解析失败；扫描版 PDF 需要先进行 OCR") from exc


def _extract_html(data: bytes) -> str:
    soup = BeautifulSoup(_decode_text(data), "html.parser")
    for node in soup(["script", "style", "noscript"]):
        node.decompose()
    return soup.get_text("\n")


def _extract_epub(data: bytes, temp_path: Path) -> str:
    temp_path.write_bytes(data)
    try:
        book = epub.read_epub(str(temp_path), options={"ignore_ncx": True})
        parts: list[str] = []
        for item in book.get_items_of_type(ITEM_DOCUMENT):
            soup = BeautifulSoup(item.get_content(), "html.parser")
            value = soup.get_text("\n", strip=True)
            if value:
                parts.append(value)
        return "\n\n".join(parts)
    except Exception as exc:
        raise DocumentError("EPUB 解析失败，请确认文件未加密且结构完整") from exc
    finally:
        temp_path.unlink(missing_ok=True)


def extract_text(filename: str, data: bytes, temp_dir: Path) -> str:
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        supported = "、".join(sorted(ALLOWED_EXTENSIONS))
        raise DocumentError(f"暂不支持 {suffix or '无扩展名'} 文件；支持 {supported}")
    if not data:
        raise DocumentError("文件内容为空")
    if len(data) > MAX_UPLOAD_BYTES:
        raise DocumentError("文件不能超过 25 MB")

    if suffix in {".txt", ".md", ".markdown"}:
        text = _decode_text(data)
    elif suffix == ".docx":
        text = _extract_docx(data)
    elif suffix == ".pdf":
        text = _extract_pdf(data)
    elif suffix in {".html", ".htm"}:
        text = _extract_html(data)
    elif suffix == ".rtf":
        text = rtf_to_text(_decode_text(data))
    else:
        text = _extract_epub(data, temp_dir / "document.epub")

    text = _clean_text(text)
    if not text:
        raise DocumentError("文档中没有提取到可朗读文字")
    return text

