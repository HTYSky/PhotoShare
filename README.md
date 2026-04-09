# PhotoShare

四人旅行小组照片分享：原图直传七牛 Kodo、服务端异步生成高质量 WebP 预览与缩略图、支持常见 RAW、姓名白名单登录、预览模式与文件管理（批量 ZIP 下载）。

## 功能概要

- **登录**：输入姓名，必须在 `ALLOWED_NAMES` 白名单中（大小写不敏感）。
- **预览**：网格缩略图、灯箱大图（预览图）、Exif、GPS 外链（OpenStreetMap）、上传者；预览生成中有 Spinner + 文案「正在生成预览」并自动轮询状态。
- **上传**：浏览器直传七牛；同一会话共用 `sessionStorage` 中的批次 ID，便于 JPEG+RAW 同名归组；可点「新批次」开始下一组。
- **批量上传**：本地 SHA-256 流式哈希 → 服务端查重（相同哈希+大小则跳过直传，仅克隆数据库记录并复用预览）；未命中则使用 **qiniu-js 分片上传**（支持断点续传，进度条显示百分比与速度）；默认 **2 路并行**。请在 `.env` 中设置 **`QINIU_REGION` 与空间区域一致**（如华北 `z1` 对应 `https://up-z1.qiniup.com`）。
- **归组**：同一上传者、同一 `batch_id`、同一文件名（去扩展名、小写）合并为一组；列表只展示一张主图（优先非 RAW）。
- **文件管理**：按分组多选或按资产多选，下载 ZIP，可选格式：`all` / `original` / `jpeg_only` / `raw_only`。

## 本地开发

### 后端

```bash
cd backend
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt
# 需要系统已安装 exiftool（Ubuntu: sudo apt install libimage-exiftool-perl）
cp ../.env.example ../.env   # 编辑七牛与白名单
cd .. && cd backend
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### 前端

```bash
cd frontend
npm install
npm run dev
```

Vite 将 `/api` 代理到 `http://127.0.0.1:8000`。

## Docker Compose

在项目根目录：

```bash
cp .env.example .env
# 填写 QINIU_*、SESSION_SECRET、ALLOWED_NAMES
docker compose up --build
```

- 前端与反代：<http://localhost:8080>（Nginx 将 `/api` 转到 `api:8000`，浏览器与 API 同域，Cookie 正常）。
- 仅调试 API：<http://localhost:8000/docs>

SQLite 数据文件在 Docker volume `photoshare_data` 中。

## 七牛配置说明

1. 创建存储空间（Bucket），建议**私有**，并绑定 **CDN 域名** 到该空间。
2. 将 `QINIU_DOMAIN` 设为该 CDN 域名（如 `cdn.example.com`，也可写完整 `https://cdn.example.com`）。
3. `QINIU_UPLOAD_URL` 与存储区域一致（华东常见 `https://up.qiniup.com`）。
4. 原文件保存在 `originals/{uuid}/{filename}`，预览在 `previews/{asset_id}/view.webp` 与 `thumb.webp`。

## 依赖拉取较慢时

构建或安装依赖若过慢，可使用 HTTP/HTTPS 代理（示例）：

```bash
export http_proxy=http://10.2.13.4:10808
export https_proxy=http://10.2.13.4:10808
```

然后再执行 `pip install`、`npm install` 或 `docker compose build`。

## 技术栈

- 后端：FastAPI、SQLAlchemy、SQLite、httpx、Pillow、pillow-heif、rawpy（LibRaw）、ExifTool（系统命令）、七牛 Python SDK。
- 前端：React 18、Vite、TypeScript、Tailwind CSS。
