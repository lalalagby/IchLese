"""Result shared by the document conversion entry points."""
from dataclasses import dataclass, field


@dataclass
class ConversionResult:
    content: dict | None = None
    warnings: list[str] = field(default_factory=list)
    rejected: bool = False
    reason: str | None = None
