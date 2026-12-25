# 動態線上講義 × GAS 課程回饋系統

第一版可運作公版輪廓。學員用動態講義投票、作答、回報理解度、繳交實作與提問；講師用即時儀表板掌握學習狀況並回饋。

目前已內建預設 **GAS 連線**。講師儀表板可在畫面切回本機示範模式；講義若要改回示範模式，將 `gasUrl` 改回空字串即可。之後換課只要修改 `COURSE_CONFIG`（可設定多題投票 `polls`、單選／多選概念檢核 `checks`、多個實作任務 `tasks`），或把講義與儀表板複製到場次子資料夾即可。

原創：萬城多學

## 檔案結構

```text
.
├── index.html          入口頁
├── handout.html        學員動態講義
├── dashboard.html      講師即時儀表板
├── gas/
│   └── Code.gs         Google Apps Script 後端
├── SETUP.md            完整上手與部署指南
└── README.md           本文件
```

前端是單檔 HTML + Tailwind CDN + 原生 JavaScript，**不需要 build step**。

## 本機預覽

```bash
python3 -m http.server 8000
```

用同一個瀏覽器開啟：

- 入口頁：<http://localhost:8000/>
- 學員講義：<http://localhost:8000/handout.html>
- 講師儀表板：<http://localhost:8000/dashboard.html>

預設會連上已部署的 GAS 後端。若改回示範模式，講義與儀表板會透過同一個瀏覽器的 localStorage 即時互通。

## 部署前端：GitHub + Cloudflare Pages

1. 將本倉庫放到 GitHub。
2. 在 Cloudflare Dashboard 建立 **Pages** 專案，選擇 **Connect to Git**，連上這個倉庫。
3. 建置設定：
   - **Framework preset**：`None`
   - **Build command**：留空
   - **Build output directory**：`.`
   - **Root directory**：留空或 `/`
   - **Production branch**：`main`
4. 部署完成後，網站會出現在 `https://<專案名稱>.pages.dev/`。

之後推送到正式分支，Cloudflare Pages 會自動重新發布。詳細步驟見 [SETUP.md](SETUP.md)。

## 部署後端：Google Sheets + `gas/Code.gs`

1. 建立 Google 試算表，從「擴充功能 → Apps Script」開啟編輯器。
2. 貼上 [`gas/Code.gs`](gas/Code.gs) 全部內容並儲存。
3. 執行 `setupDatabase()`，建立 6 張工作表。
4. 在指令碼屬性設定 `INSTRUCTOR_PIN`（必填）；若要使用 AI 診斷，再設定 `GEMINI_API_KEY`。
5. 部署為網頁應用程式：執行身分選「我」，存取權限選「所有人」。
6. 本公版已把正式 `/exec` 網址填入講義的 `COURSE_CONFIG.gasUrl` 與儀表板的 `COURSE_CONFIG.defaultGasUrl`。若之後更換後端，再更新這兩個欄位（儀表板也可在畫面直接套用）。

完整步驟見 [SETUP.md](SETUP.md)。

## 換課與一庫多課

- **換課**：同步修改 `handout.html` 與 `dashboard.html` 的 `COURSE_CONFIG`（`courseId`、投票／檢核／任務 ID、選項 ID 必須一致）。`polls`、`tasks` 為陣列；概念檢核可用 `type: "single"` 或 `type: "multiple"`。舊版單一 `poll`、`task` 欄位仍可讀取。
- **一庫多課**：把這兩個 HTML 複製到子資料夾，例如 `sessions/math-2027/`，再各自修改該場次的 `COURSE_CONFIG`。Cloudflare Pages 會一併發布子路徑。
- 同一份 GAS 與試算表可用不同 `courseId` 區分多門課的資料。

## 嵌入 Google Sites

1. 先把前端部署到 Cloudflare Pages，取得 https 網址。
2. 在 Google Sites 選擇「插入 → 嵌入」，貼上講義網址。
3. 嵌入區塊建議拉寬，高度至少 800px；手機瀏覽時另外提供「在新分頁開啟講義」連結。
4. 講師儀表板不要嵌在學員看得到的公開頁面。

## 授權與來源

原創：萬城多學
