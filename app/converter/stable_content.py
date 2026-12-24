"""Stable content identity using the validated V1-F algorithm."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import re


FINGERPRINT_PATTERN = re.compile(r"^[0-9a-fA-F]{64}$")
TEXT_NODE_TYPES = {"title", "heading", "paragraph"}
SUPPORTED_NODE_TYPES = TEXT_NODE_TYPES | {"list", "table", "image"}


class IdentityError(ValueError):
    """Stable, user-readable failure at the V1-F public seam."""


def _semantic_value(value, ignored):
    if isinstance(value, dict):
        return {
            key: _semantic_value(item, ignored)
            for key, item in value.items()
            if key not in ignored
        }
    if isinstance(value, list):
        return [_semantic_value(item, ignored) for item in value]
    return value


def _validate_content(content: dict) -> None:
    if not isinstance(content, dict) or content.get("type") != "document":
        raise IdentityError("规范化内容必须是 document 节点。")
    children = content.get("children")
    if not isinstance(children, list):
        raise IdentityError("规范化内容必须包含 children 列表。")
    for node in children:
        if not isinstance(node, dict) or node.get("type") not in SUPPORTED_NODE_TYPES:
            node_type = node.get("type") if isinstance(node, dict) else None
            raise IdentityError(f"不支持的规范化节点：{node_type}。")
        node_type = node["type"]
        if node_type in TEXT_NODE_TYPES and not isinstance(node.get("text"), str):
            raise IdentityError(f"{node_type} 节点缺少文本。")
        if node_type == "list" and not all(
            isinstance(item, str) for item in node.get("items", [])
        ):
            raise IdentityError("list 节点的 items 必须是文本列表。")
        if node_type == "table" and not isinstance(node.get("rows"), list):
            raise IdentityError("table 节点缺少 rows。")
        if node_type == "image" and not isinstance(node.get("ref"), str):
            raise IdentityError("image 节点缺少 ref。")


def _content_id(book_fingerprint: str, content: dict, ignored) -> str:
    payload = {
        "book_fingerprint": book_fingerprint.lower(),
        "content": _semantic_value(content, ignored),
    }
    canonical = json.dumps(
        payload,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return f"sha256:{digest}"


def build_identity(book_fingerprint: str, content: dict, ignored) -> dict:
    """Assign deterministic identities to one immutable normalized content stream."""
    if not isinstance(book_fingerprint, str) or not FINGERPRINT_PATTERN.fullmatch(
        book_fingerprint
    ):
        raise IdentityError("受管副本身份必须是 64 位 SHA-256。")
    _validate_content(content)
    normalized_fingerprint = book_fingerprint.lower()
    content_id = _content_id(normalized_fingerprint, content, ignored)
    units = []
    section_ordinal = 0

    def add_unit(kind: str, node_index: int, *, text=None, **fields) -> None:
        ordinal = len(units)
        unit = {
            "id": f"{content_id}:u{ordinal:08d}",
            "section_id": f"{content_id}:s{section_ordinal:06d}",
            "kind": kind,
            "node_index": node_index,
        }
        if text is not None:
            unit["text"] = text
        unit.update(fields)
        units.append(unit)

    for node_index, node in enumerate(content["children"]):
        node_type = node["type"]
        if node_type == "heading" and node["level"] == 1:
            section_ordinal += 1
        source_map = deepcopy(node.get("source_map"))
        trace = {"source_map": source_map} if source_map is not None else {}
        if node_type in TEXT_NODE_TYPES:
            add_unit(node_type, node_index, text=node["text"], **trace)
        elif node_type == "list":
            for item_index, text in enumerate(node.get("items", [])):
                add_unit(
                    "list_item",
                    node_index,
                    text=text,
                    item_index=item_index,
                    ordered=bool(node.get("ordered")),
                    **trace,
                )
        elif node_type == "image":
            add_unit("image", node_index, ref=node["ref"], **trace)
        else:
            add_unit("table", node_index, rows=deepcopy(node["rows"]), **trace)

    return {
        "type": "stable_content",
        "book_fingerprint": normalized_fingerprint,
        "content_id": content_id,
        "units": units,
    }
