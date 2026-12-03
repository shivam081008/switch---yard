"""Vercel entrypoint.

Vercel loads a FastAPI app from a supported entrypoint file at the project root.
The application itself is built in ``backend/main.py``, so this module only
re-exports it. Both the Vercel preset and the documented local command,
``uvicorn backend.main:app``, therefore run the same object with the same
middleware, routes and frontend directory.
"""

from __future__ import annotations

from backend.main import app

__all__ = ["app"]
