from django.core.checks import Error, register


@register()
def mcp_tool_registry(app_configs, **kwargs):
    """Refuse to start when an MCP tool has no usable schema or no valid access level."""
    from . import mcp

    return [Error(f"MCP tool registry: {problem}", id="ledger.E001") for problem in mcp.registry_problems()]
