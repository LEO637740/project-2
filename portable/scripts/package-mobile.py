"""Package public application files only. Machine-specific records stay outside the ZIP."""
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile
from package_integrity import check_release

def package_inputs(root):
    site = root.parent / "crop-monitor-site"
    offline = root / "dist/青禾种植监测-手机离线演示.html"
    field_files = ["field-access.mjs", "field-admin.mjs", "field-weather.mjs",
                   "field-inspection.mjs", "field-hikvision.mjs", "field-schema.sql"]
    included = ["使用说明.txt", "启动手机演示.command", "启动手机演示.cmd",
                "现场接入/接入说明.md", "现场接入/基地模板.json", "现场接入/采样模板.json",
                "lan/server.mjs", "lan/schema.sql", "lan/show-qr.cjs"]
    included.extend("lan/" + name for name in field_files)
    included.extend("现场接入/微信小程序/" + name for name in [
        "接入说明.md", "pages/field-monitor/index.js", "pages/field-monitor/index.json",
        "pages/field-monitor/index.wxml",
    ])
    inputs = {name: root / name for name in included}
    inputs[offline.name] = offline
    inputs["lan/site-worker.mjs"] = root / "lan/site-worker.mjs"
    # Only the QR renderer's shipped dependencies are public. Ignore other local scripts.
    for module in ("index", "QR8bitByte", "QRBitBuffer", "QRErrorCorrectLevel", "QRMaskPattern",
                   "QRMath", "QRMode", "QRPolynomial", "QRRSBlock", "QRUtil"):
        name = f"lan/vendor/QRCode/{module}.js"
        inputs[name] = root / name
    inputs["lan/vendor/qrcode-terminal-LICENSE"] = root / "lan/vendor/qrcode-terminal-LICENSE"
    for dependency in ("react", "react-dom", "scheduler", "lucide-react"):
        inputs[f"lan/vendor/licenses/{dependency}.txt"] = site / "node_modules" / dependency / "LICENSE"
    inputs["lan/vendor/licenses/hls.js.txt"] = site / "src/vendor/hls.js-1.7.4/LICENSE"
    inputs["lan/vendor/licenses/noble-hashes.txt"] = root / "browser/vendor/noble-hashes-2.0.1/LICENSE"
    return inputs


def main():
    root = Path(__file__).resolve().parents[1]
    dist = root / "dist"
    archive = dist / "青禾种植监测-免VPN演示包.zip"
    check_release(root)
    inputs = package_inputs(root)
    with NamedTemporaryFile(dir=dist, prefix=".mobile-", suffix=".zip", delete=False) as tmp:
        new_archive = Path(tmp.name)
    try:
        with ZipFile(new_archive, "w", compression=ZIP_DEFLATED, compresslevel=9) as package:
            for name, path in inputs.items():
                package.write(path, name)
        with ZipFile(new_archive) as package:
            if package.testzip() or set(package.namelist()) != set(inputs) or len(package.infolist()) != len(inputs):
                raise ValueError("手机包完整性检查失败")
            for name, path in inputs.items():
                if package.read(name) != path.read_bytes():
                    raise ValueError("压缩包成员与输入不一致：" + name)
        new_archive.chmod(0o644)
        new_archive.replace(archive)
    finally:
        new_archive.unlink(missing_ok=True)
    print(f"{archive} · {len(inputs)} 个条目 · {archive.stat().st_size} 字节 · SHA-256 {sha256(archive.read_bytes()).hexdigest()}")


if __name__ == "__main__":
    main()
