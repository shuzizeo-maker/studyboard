# 動態線上講義 × GAS 課程回饋系統 — 快速上手與部署指南

> 第一版可運作公版輪廓（MVP）
>
> 原創：萬城多學

---

## 一、檔案說明

| 檔案 | 用途 |
| --- | --- |
| `index.html` | 入口頁：連到學員講義與講師儀表板 |
| `handout.html` | 學員動態講義（單檔 HTML + Tailwind CDN + 原生 JavaScript） |
| `dashboard.html` | 講師即時儀表板 |
| `gas/Code.gs` | Google Apps Script 後端（搭配 Google Sheets 儲存資料） |
| `SETUP.md` | 本說明文件 |
| `README.md` | 專案總覽與 Cloudflare Pages 部署摘要 |

系統有兩種運作模式：

- **GAS 連線模式（目前預設）**：`handout.html` 的 `gasUrl` 與 `dashboard.html` 的 `defaultGasUrl` 已填入正式 Web App 網址。資料集中存在 Google Sheets，不同裝置的學員都能一起參與。
- **本機示範模式**：將講義的 `gasUrl` 改回空字串，或在儀表板畫面選擇「🧪 示範模式」後啟用。資料存在瀏覽器的 localStorage（共用前綴 `wancheng_handout_demo_v1`），並預載擬真範例資料。用同一個瀏覽器分別開啟講義與儀表板，就能看到兩邊即時互通。

前端是靜態網站，**不需要 build step**。建議以 **GitHub + Cloudflare Pages** 部署；後端仍使用 Google Sheets 與 `gas/Code.gs`。

---

## 二、本機預覽與示範模式

1. 建議先在資料夾中啟動簡易本機伺服器（避免部分瀏覽器限制 `file://` 的 localStorage）：

   ```bash
   cd studyboard
   python3 -m http.server 8000
   ```

2. 用同一個瀏覽器開啟：
   - 入口頁：<http://localhost:8000/>
   - 學員講義：<http://localhost:8000/handout.html>
   - 講師儀表板：<http://localhost:8000/dashboard.html>
3. 目前預設為 GAS 連線：講義會直接讀寫正式後端；儀表板需輸入講師 PIN 碼後按「套用」。
4. 若要改用示範模式：在儀表板將資料來源改為「🧪 示範模式」並套用；講義則把 `COURSE_CONFIG.gasUrl` 改回 `""`。示範模式下，講義與儀表板會透過同一個瀏覽器的 storage 事件同步。
5. 示範模式想重新開始時，按儀表板上的「♻️ 一鍵重置示範資料」。

> 直接雙擊開啟 HTML 檔也可以瀏覽，但若瀏覽器封鎖 `file://` 的 localStorage，系統會改用記憶體備援，此時兩個分頁之間就無法互通，因此建議使用本機伺服器或部署到網站。

---

## 三、以 GitHub + Cloudflare Pages 部署前端

本專案是純靜態檔案，Cloudflare Pages 可直接發布根目錄，不必安裝套件或執行建置。

### 步驟 1：把程式放到 GitHub

1. 將本倉庫推送到 GitHub（例如 `shuzizeo-maker/studyboard`）。
2. 確認根目錄至少包含 `index.html`、`handout.html`、`dashboard.html`。

### 步驟 2：建立 Cloudflare Pages 專案

1. 登入 [Cloudflare Dashboard](https://dash.cloudflare.com/)，進入 **Workers & Pages**。
2. 選擇 **Create** → **Pages** → **Connect to Git**，授權並選取這個 GitHub 倉庫。
3. 設定建置：
   - **Production branch**：`main`（或你實際要發布的分支）
   - **Framework preset**：`None`
   - **Build command**：留空（不要填 `npm run build`）
   - **Build output directory**：`.`（根目錄）
   - **Root directory**：留空，或填 `/`
4. 按 **Save and Deploy**。完成後會得到 `https://<專案名稱>.pages.dev` 網址。

之後只要推送到正式分支，Cloudflare Pages 就會自動重新發布。

### 步驟 3：確認網站可開啟

- 入口頁：`https://<專案名稱>.pages.dev/`
- 學員講義：`https://<專案名稱>.pages.dev/handout.html`
- 講師儀表板：`https://<專案名稱>.pages.dev/dashboard.html`

講師儀表板建議不要放在學員看得到的公開選單；可把網址只給講師，或另外用 Cloudflare Access 限制。

---

## 四、部署 GAS 後端

### 步驟 1：建立 Google Sheets

1. 前往 [Google Sheets](https://sheets.google.com) 建立一份空白試算表，命名例如「動態講義回饋資料庫」。
2. 點選上方選單「**擴充功能 → Apps Script**」，開啟指令碼編輯器。

### 步驟 2：貼上 `gas/Code.gs`

1. 刪除編輯器中原本的 `myFunction` 內容。
2. 將倉庫中 `gas/Code.gs` 的全部內容貼上，按「儲存」。

### 步驟 3：執行 setupDatabase()

1. 在編輯器上方的函式下拉選單選擇 `setupDatabase`，按「執行」。
2. 第一次執行會要求授權，請選擇你的帳號並允許（畫面若出現「Google 尚未驗證這個應用程式」，點「進階 → 前往（專案名稱）」即可，因為這是你自己的腳本）。
3. 回到試算表，會看到自動建立的 6 張工作表，皆已寫入標題列、凍結首列並設定欄寬：

| 工作表 | 內容 |
| --- | --- |
| `CourseConfig` | 課程設定（課程代碼、課程名稱等） |
| `Polls` | 即時投票紀錄（同一學員同一題只保留最新一票） |
| `ConceptChecks` | 概念檢核作答紀錄 |
| `Surveys` | 理解度與文字回饋 |
| `Submissions` | 實作繳交、修訂次數、狀態、講師回饋與修訂歷程 |
| `Questions` | 提問牆、按讚、講師回覆與解決狀態 |

### 步驟 4：設定 Script Properties（指令碼屬性）

1. 在 Apps Script 編輯器左側點「**專案設定**」（齒輪圖示）。
2. 捲到「**指令碼屬性**」，按「新增指令碼屬性」：

| 屬性名稱 | 是否必填 | 說明 |
| --- | --- | --- |
| `INSTRUCTOR_PIN` | 必填 | 講師 PIN 碼，查看儀表板、批改、回覆與 AI 診斷都需要 |
| `GEMINI_API_KEY` | 選填 | Gemini API 金鑰，只有使用 AI 診斷時需要；金鑰只存在伺服器端 |
| `CACHE_TTL_SEC` | 選填 | 儀表板彙整快取秒數，預設 10 |
| `GEMINI_MODEL` | 選填 | Gemini 模型名稱，預設 `gemini-2.5-flash` |
| `SPREADSHEET_ID` | 選填 | 若腳本是獨立建立（非從試算表開啟），請填入試算表網址中的 ID |

### 步驟 5：部署為 Web App

1. 點右上角「**部署 → 新增部署作業**」。
2. 類型選擇「**網頁應用程式**」。
3. 設定：
   - 說明：例如「動態講義回饋系統 v1」
   - 執行身分：**我**
   - 誰可以存取：**所有人**（學員不需登入即可送出）
4. 按「部署」，複製「**網頁應用程式網址**」（結尾為 `/exec`）。
5. 在瀏覽器開啟該網址，若看到 `{"ok":true,"data":{"message":"動態講義回饋系統後端運作中"...}}` 代表部署成功。

> 之後若修改了 `gas/Code.gs`，請使用「部署 → 管理部署作業 → 編輯（鉛筆）→ 版本：新版本 → 部署」，網址才會維持不變並套用新程式碼。本輪後端僅放寬概念檢核「作答選項」長度，並在統計時整理多選作答鍵值；工作表欄位不變，既有資料可繼續使用。若要讓正式 GAS 模式完整套用這些統計細節，請重新部署一版新的 Web App。

---

## 五、讓前端連上 GAS

本公版已內建正式 GAS 網址：

```text
https://script.google.com/macros/s/AKfycbzxLAXMGbLKPOo3uCByyE2lLtq0_LV9_TRaISwg6hOtFcBxNvfaK0eKz7m1IwEsnu_CPA/exec
```

### 學員講義

`handout.html` 最上方的 `COURSE_CONFIG.gasUrl` 已填入上述網址，開啟後右上角會顯示「☁️ GAS 連線」。若要改回本機示範模式，把網址改成空字串：

```js
gasUrl: "",
```

若之後更換後端，再改成新的 `/exec` 網址即可。

### 講師儀表板

- `dashboard.html` 的 `COURSE_CONFIG.defaultGasUrl` 已填入同一個網址，預設為 GAS 連線。
- 仍可在儀表板上方改選「🧪 示範模式」，或輸入其他網址與講師 PIN 碼後按「套用」。設定（含講師 PIN 碼）會保存在這台裝置的 `localStorage`，下次開啟不必重打。

### 技術備註

- 前端 POST 使用 `Content-Type: text/plain;charset=utf-8` 傳送 JSON 字串，避免瀏覽器對 GAS 發出 CORS 預檢請求（preflight）。
- 所有寫入都經過 `LockService.getScriptLock()`，避免多人同時送出時互相覆蓋。
- 儀表板彙整結果會以 `CacheService` 快取（預設 10 秒），任何寫入都會清除快取，可減少試算表讀取次數，對免費帳號的配額較友善。
- 儀表板預設每 30 秒自動更新，可改為 15 秒或關閉，人多時建議使用 30 秒或手動重新整理。

---

## 六、快速換課與一庫多課

### 同一組檔案換課

換課時只需要修改設定區，不必動到程式邏輯：

1. 在 `handout.html` 最上方的 `COURSE_CONFIG` 修改：
   - `courseId`：換成新的課程代碼（例如 `"math-grade6-fraction-2027"`），不同課程的資料就會分開存放。
   - `title`、`subtitle`、`audience`、`duration`：課程資訊。
   - `sections`：講義章節（`body` 可使用簡單 HTML）。
   - `polls`：即時投票題目與選項（可放多題；舊版單一 `poll` 仍相容）。
   - `checks`：概念檢核題、正解（`answer`）與解析（`explanation`）。`type` 可為 `single`（預設）或 `multiple`；多選題的 `answer` 請用選項 ID 陣列，例如 `["a","c","d"]`。
   - `survey`：理解度問卷文字。
   - `tasks`：實作任務陣列，每個任務需有獨立 `id`、說明與檢核清單（舊版單一 `task` 仍相容）。
2. 在 `dashboard.html` 的 `COURSE_CONFIG` 同步修改 `courseId`、`title`、`polls`、`checks`、`tasks`（題目 ID、任務 ID 與選項 ID 必須和講義一致，儀表板才能正確顯示文字與盲點分析）。
3. 若使用 GAS，可在 `CourseConfig` 工作表更新課程名稱作為紀錄（資料列以「課程ID」欄區分，同一份試算表可以累積多門課的資料）。

### 用子資料夾管理多門課

Cloudflare Pages 會發布整個倉庫根目錄，因此可以用子資料夾同時放多個場次：

```text
studyboard/
  index.html
  handout.html
  dashboard.html
  gas/Code.gs
  sessions/
    math-grade6-fraction-2027/
      handout.html
      dashboard.html
    ai-classroom-2027-spring/
      handout.html
      dashboard.html
```

建議做法：

1. 複製根目錄的 `handout.html` 與 `dashboard.html` 到新的場次資料夾。
2. 修改該資料夾內兩邊的 `COURSE_CONFIG`，並給一個獨立的 `courseId`。
3. 推送到 GitHub 後，Cloudflare Pages 會一併發布，例如：
   - `https://<專案名稱>.pages.dev/sessions/math-grade6-fraction-2027/handout.html`
   - `https://<專案名稱>.pages.dev/sessions/math-grade6-fraction-2027/dashboard.html`
4. 根目錄的 `index.html` 可繼續作為公版入口；若要列出各場次，可自行在入口頁加上對應連結。

同一份 GAS 後端與試算表可以服務多門課，只要各場次使用不同的 `courseId`。

---

## 七、嵌入 Google Sites

1. 將前端部署到 Cloudflare Pages（或其他 https 網站空間），取得講義網址，例如 `https://<專案名稱>.pages.dev/handout.html`。
2. 在 Google Sites 編輯頁面，選擇「**插入 → 嵌入**」，貼上網址或嵌入程式碼。
3. 建議設定：
   - 嵌入區塊盡量拉寬，並把高度拉到足夠（建議 800px 以上），講義會在 iframe 內自行捲動。
   - 學員用手機瀏覽 Google Sites 時，iframe 高度有限，建議另外提供「在新分頁開啟講義」的連結，操作會更順暢。
4. 本系統已針對 iframe 做相容處理：
   - 不使用 `window.top`，避免跨來源 iframe 報錯。
   - `localStorage` 存取皆包在 `try/catch` 中，無法使用時自動改用記憶體備援。
   - 版面採響應式設計，支援手機、iPad 平板與桌機；手機與平板的章節導覽會變成可橫向滑動的頁籤列。
5. 講師儀表板建議不要公開嵌入在學員看得到的頁面；雖然 GAS 模式需要 PIN 碼才能讀取，仍建議只放在講師自己的頁面或直接開新分頁使用。

---

## 八、功能一覽

**學員講義**
- 閱讀進度條、連線模式標籤、音效開關（Web Audio API 合成，無外部音檔）、身分設定（記在本機）
- 即時投票（可放多題、可改票，依 `pollId` 顯示即時比例長條圖）
- 概念檢核（單選立即顯示對錯；多選以勾選框送出，全對才算答對，並標示漏選／誤選與解析）
- 理解度回報（1～5 分燈號＋文字回饋）
- 多個實作任務各自繳交與修正版重新提交（顯示待檢閱／建議修正／已通過與講師回饋、修訂次數）
- 提問牆（可匿名、按讚附議、查看講師回覆）

**講師儀表板**
- KPI：參與人數、平均理解度、檢核平均答對率、實作繳交數、待回覆提問數
- 各題投票分布、理解度分布、概念盲點排行（單選顯示常見錯誤選項；多選顯示常見錯誤組合與最常判斷失準的選項）
- 實作批改與回饋（可依任務與狀態篩選）、提問回覆與標記已解決
- AI 課堂診斷與教學建議（示範模式提供依統計產生的摘要範例）
- 手動重新整理、自動更新間隔、匯出 CSV、重置示範資料

---

## 九、常見問題

- **Cloudflare Pages 部署失敗或網站空白**：確認 Build command 留空、Build output directory 為 `.`，且根目錄有 `index.html`。
- **儀表板顯示「講師 PIN 碼錯誤」**：確認輸入的 PIN 與指令碼屬性 `INSTRUCTOR_PIN` 完全相同。
- **顯示「找不到工作表」**：請先執行一次 `setupDatabase()`。
- **AI 診斷顯示尚未設定金鑰**：在指令碼屬性新增 `GEMINI_API_KEY`。
- **前端顯示同步失敗**：確認 Web App 的存取權限為「所有人」，且網址結尾為 `/exec`。

---

原創：萬城多學
