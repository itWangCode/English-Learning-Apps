from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
GENERATED_DIR = BASE_DIR / "generated"
UPLOAD_DIR = BASE_DIR / "uploads"

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_TEXT_LENGTH = 1_000_000
JOB_RETENTION_HOURS = 24

ALLOWED_EXTENSIONS = {
    ".txt",
    ".md",
    ".markdown",
    ".docx",
    ".pdf",
    ".html",
    ".htm",
    ".rtf",
    ".epub",
}


def ensure_directories() -> None:
    GENERATED_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
