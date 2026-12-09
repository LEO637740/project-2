"""Check the source copies, SQLite/D1 structure and compiled bytes before publishing."""
import json
import sqlite3
import subprocess
from pathlib import Path
from tempfile import NamedTemporaryFile


def identical(left, right):
    if left.read_bytes() != right.read_bytes():
        raise ValueError(f"文件内容不一致：{left} / {right}")


def file_names(root):
    return {p.relative_to(root) for p in root.rglob("*") if p.is_file()}


def check_frontend(source, mirror):
    expected = file_names(source)
    actual = file_names(mirror)
    if actual - {Path("vite-env.d.ts")} != expected:
        raise ValueError(f"前端文件清单不一致：{(actual ^ expected) - {Path('vite-env.d.ts')}}")
    for name in sorted(expected):
        identical(source / name, mirror / name)


def structure(scripts):
    db = sqlite3.connect(":memory:")
    try:
        for path in scripts:
            db.executescript(path.read_text(encoding="utf-8"))
        return dict(db.execute("SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name GLOB 'field_*' "
                               "OR (sql IS NOT NULL AND tbl_name GLOB 'field_*')"))
    finally:
        db.close()


def check_schema(master, portable, migrations):
    identical(master, portable)
    entries = json.loads((migrations / "meta/_journal.json").read_text(encoding="utf-8"))["entries"]
    files = [migrations / (e["tag"] + ".sql") for e in entries]
    if ([e["idx"] for e in entries] != list(range(len(entries)))
            or len(set(files)) != len(files) or set(files) != set(migrations.glob("*.sql"))):
        raise ValueError("迁移脚本与 journal 的登记或顺序不一致")
    source = structure([master])
    upgraded = structure(files)
    if source != upgraded:
        changed = sorted(k for k in set(source) | set(upgraded) if source.get(k) != upgraded.get(k))
        raise ValueError("现场 SQLite 与迁移后的结构不一致：" + ", ".join(changed))


def check_release(portable):
    site = portable.parent / "crop-monitor-site"
    master = portable.parent / "phase2-fusion-main"
    check_frontend(master / "frontend/src/crop-monitor", site / "src")
    check_schema(master / "backend/src/field-schema.sql", portable / "lan/field-schema.sql", site / "drizzle")
    migrations = file_names(site / "drizzle")
    packaged_migrations = file_names(site / "dist/drizzle")
    if migrations != packaged_migrations:
        raise ValueError(f"站点构建迁移文件清单不一致：{sorted(migrations ^ packaged_migrations)}")
    for name in sorted(migrations):
        identical(site / "drizzle" / name, site / "dist/drizzle" / name)
    subprocess.run(["node", site / "scripts/sync-harness.mjs", "--check"], check=True)
    subprocess.run(["node", site / "scripts/release-inputs.mjs"], check=True)
    identical(site / "dist/server/index.js", portable / "lan/site-worker.mjs")
    with NamedTemporaryFile(suffix=".html", delete=False) as temp:
        rebuilt = Path(temp.name)
    try:
        subprocess.run(["node", portable / "scripts/build-offline.mjs", rebuilt], check=True, stdout=subprocess.DEVNULL)
        identical(rebuilt, portable / "dist/青禾种植监测-手机离线演示.html")
    finally:
        rebuilt.unlink(missing_ok=True)
