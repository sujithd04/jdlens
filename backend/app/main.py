import os
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from .db import init_app_tables, sync_proforma_index
from .routers import analytics, auth, chat, jds, learning_queue, matcher, proformas, resumes


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_app_tables()
    sync_proforma_index()
    yield


app = FastAPI(
    title="JDLens",
    description="Public Job Description intelligence and skill-matching platform with JDPilot RAG assistant.",
    version="2.0.0",
    lifespan=lifespan,
)

allowed_origins = os.getenv(
    "ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
).split(",")

app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in allowed_origins],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    max_age=86400,
)

app.include_router(auth.router)
app.include_router(proformas.router)
app.include_router(analytics.router)
app.include_router(matcher.router)
app.include_router(chat.router)
app.include_router(jds.router)
app.include_router(resumes.router)
app.include_router(resumes.public_router)
app.include_router(learning_queue.router)


@app.get("/api/health")
def health():
    return {"status": "ok"}


DIST_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(DIST_DIR), html=True), name="frontend")