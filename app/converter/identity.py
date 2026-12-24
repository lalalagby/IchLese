"""Stable content identity using the validated V1-F algorithm."""
from stable_content import IdentityError, build_identity


_ID_METADATA = frozenset(("source_map", "pdfPoint", "id", "section_id"))


def assign_stable_identity(book_fingerprint: str, content: dict) -> dict:
    return build_identity(book_fingerprint, content, _ID_METADATA)
