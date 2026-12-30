"""Asset Engine inference worker.

The worker is a long-lived process supervised by the Tauri app. It speaks
newline-delimited JSON on stdout (reserved for the protocol) and logs on
stderr. See ``server.py`` for the protocol and ``adapters/`` for model code.
"""

__version__ = "2.0.0"
