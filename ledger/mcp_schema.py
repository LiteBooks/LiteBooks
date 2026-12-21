"""Checks MCP tool arguments against a tool's input schema.

Only the JSON Schema keywords LiteBooks tools use are supported. A schema that
uses any other keyword is refused when its tool is registered, so a constraint
is never silently skipped.
"""

SUPPORTED_KEYWORDS = {
    "type", "properties", "required", "additionalProperties", "enum", "items",
    "minItems", "maxItems", "minLength", "maxLength", "minimum", "maximum",
    # Annotations: no effect on validation.
    "default", "description", "title", "examples",
}
TYPES = {"object", "array", "string", "integer", "number", "boolean", "null"}


def type_matches(expected, value):
    if expected == "null":
        return value is None
    if expected == "boolean":
        return isinstance(value, bool)
    if expected == "integer":
        return isinstance(value, int) and not isinstance(value, bool) or isinstance(value, float) and value.is_integer()
    if expected == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected == "string":
        return isinstance(value, str)
    if expected == "array":
        return isinstance(value, list)
    if expected == "object":
        return isinstance(value, dict)
    return False


def type_name(value):
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, list):
        return "array"
    return "object"


def join(path, key):
    return f"{path}.{key}" if path else str(key)


def validate(schema, value, path="", format_check=None):
    """Field-level problems with value, as [{"field": ..., "message": ...}]. Empty means valid.

    format_check(field_name, property_schema, value) may return a message for a
    string or number that has the right JSON type but the wrong form.
    """
    errors = []

    def fail(message):
        errors.append({"field": path or "(arguments)", "message": message})

    expected = schema.get("type")
    if expected is not None:
        allowed = expected if isinstance(expected, list) else [expected]
        if not any(type_matches(item, value) for item in allowed):
            fail(f"must be {' or '.join(allowed)}, not {type_name(value)}.")
            return errors
    if "enum" in schema and value not in schema["enum"]:
        fail(f"must be one of: {', '.join(map(str, schema['enum']))}.")
    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            fail(f"must be at least {schema['minLength']} characters.")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            fail(f"must be at most {schema['maxLength']} characters.")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            fail(f"must be at least {schema['minimum']}.")
        if "maximum" in schema and value > schema["maximum"]:
            fail(f"must be at most {schema['maximum']}.")
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            fail(f"must have at least {schema['minItems']} item(s).")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            fail(f"must have at most {schema['maxItems']} item(s).")
        if isinstance(schema.get("items"), dict):
            for index, item in enumerate(value):
                errors.extend(validate(schema["items"], item, f"{path}[{index}]", format_check))
    if isinstance(value, dict):
        properties = schema.get("properties") or {}
        for key in schema.get("required") or ():
            if key not in value or value[key] is None:
                errors.append({"field": join(path, key), "message": "is required."})
        for key, item in value.items():
            if key in properties:
                if item is None and key not in (schema.get("required") or ()):
                    continue  # Tools treat an explicit null like an omitted optional field.
                errors.extend(validate(properties[key], item, join(path, key), format_check))
            elif schema.get("additionalProperties") is False:
                errors.append({"field": join(path, key), "message": f"is not a field of this tool. Allowed: {', '.join(properties) or 'none'}."})
            elif isinstance(schema.get("additionalProperties"), dict):
                errors.extend(validate(schema["additionalProperties"], item, join(path, key), format_check))
    if format_check and not errors and isinstance(value, (str, int, float)) and not isinstance(value, bool) and path:
        message = format_check(path.rsplit(".", 1)[-1].split("[", 1)[0], schema, value)
        if message:
            fail(message)
    return errors


def schema_problems(schema, path="inputSchema"):
    if not isinstance(schema, dict):
        return [f"{path} must be a JSON Schema object."]
    problems = [f"{path} uses unsupported keyword {key!r}." for key in sorted(set(schema) - SUPPORTED_KEYWORDS)]
    expected = schema.get("type")
    for item in expected if isinstance(expected, list) else [expected] if expected else []:
        if item not in TYPES:
            problems.append(f"{path} has unknown type {item!r}.")
    for key, item in (schema.get("properties") or {}).items():
        problems.extend(schema_problems(item, f"{path}.properties.{key}"))
    if isinstance(schema.get("items"), dict):
        problems.extend(schema_problems(schema["items"], f"{path}.items"))
    if isinstance(schema.get("additionalProperties"), dict):
        problems.extend(schema_problems(schema["additionalProperties"], f"{path}.additionalProperties"))
    return problems


def tool_problems(item, access_levels):
    problems = []
    if not item.input_schema:
        return ["has no input schema."]
    problems.extend(schema_problems(item.input_schema))
    if item.input_schema.get("type") != "object":
        problems.append('inputSchema must have type "object".')
    if item.output_schema is not None:
        problems.extend(schema_problems(item.output_schema, "outputSchema"))
    if item.access not in access_levels:
        problems.append(f"access must be one of {', '.join(access_levels)}, not {item.access!r}.")
    if not callable(item.handler):
        problems.append("has no handler.")
    return problems
