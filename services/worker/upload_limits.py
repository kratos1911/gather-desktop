"""Bounded supported-file sizes. Extracted text keeps its own 64 KiB limit."""
TEXT_BYTES = 65536
DOCUMENT_BYTES = 2 * 1024 * 1024
IMAGE_BYTES = 1024 * 1024
REQUEST_BYTES = 3 * 1024 * 1024


def file_limit(media, *, trial=False):
    if not trial:
        return TEXT_BYTES
    if media in ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'):
        return DOCUMENT_BYTES
    if media in ('image/png', 'image/jpeg'):
        return IMAGE_BYTES
    return TEXT_BYTES
