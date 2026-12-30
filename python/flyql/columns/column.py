import json
from typing import List, Dict, Any, Optional
from flyql.core.key import Key
from flyql.core.parameter import Parameter
from flyql.core.range import Range


def _step_as_dict(step: Dict[str, Any]) -> Dict[str, Any]:
    arguments = [
        {"name": a.name, "positional": a.positional} if isinstance(a, Parameter) else a
        for a in step["arguments"]
    ]
    return {"name": step["name"], "arguments": arguments}


class ParsedColumn:
    def __init__(
        self,
        name: str,
        transformers: List[Dict[str, Any]],
        alias: Optional[str],
        key: Optional[Key] = None,
        display_name: str = "",
        name_range: Optional[Range] = None,
        transformer_ranges: Optional[List[Dict[str, Any]]] = None,
        renderers: Optional[List[Dict[str, Any]]] = None,
        renderer_ranges: Optional[List[Dict[str, Any]]] = None,
        segment_ranges: Optional[List[Range]] = None,
    ):
        self.name = name
        self.transformers = transformers
        self.alias = alias
        self.key = key
        self.display_name = display_name
        self.name_range = name_range
        self.transformer_ranges = transformer_ranges
        self.renderers = renderers or []
        self.renderer_ranges = renderer_ranges
        # Source range of each segment of the name, quotes included. The
        # parser sets it; it is None for a column that the host built.
        self.segment_ranges = segment_ranges

    @property
    def segments(self) -> List[str]:
        return self.key.segments if self.key else [self.name]

    @property
    def is_segmented(self) -> bool:
        return self.key.is_segmented if self.key else False

    def as_dict(self) -> Dict[str, Any]:
        result: Dict[str, Any] = {
            "name": self.name,
            "transformers": [_step_as_dict(t) for t in self.transformers],
            "alias": self.alias,
            "segments": self.segments,
            "is_segmented": self.is_segmented,
            "display_name": self.display_name,
        }
        if self.renderers:
            result["renderers"] = [_step_as_dict(r) for r in self.renderers]
        return result

    def as_json(self) -> str:
        return json.dumps(self.as_dict())
