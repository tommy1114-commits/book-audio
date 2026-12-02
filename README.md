# 聽書架

匯入含文字、無 DRM 的 EPUB。即時朗讀使用瀏覽器的語音，鎖屏播放則由 Piper Plus 在裝置上合成一段連續 WAV。書籍正文和生成的音檔保存在此裝置的瀏覽器，試算表只收到檔案雜湊與進度。

## 播放

1. 選「匯入 EPUB」並選擇一本書。
2. 選章節後可閱讀整章內文。點任一段會從那一段開始聽。「目前位置」可跳回正在讀的段落。
3. 要鎖屏時，選一段預備長度並按「生成音檔」。首次會下載語音模型。建議先用 5 分鐘測試手機的鎖屏表現。
4. 音檔出現後，直接按音檔播放器的播放鍵，然後鎖屏。播完這段後，解鎖並從下一段生成。

可選 1、5、10、15、30 或 60 分鐘，書尾可能更短。生成耗時和可用長度受裝置效能、記憶體與瀏覽器儲存配額影響。以同一段音檔連續播放，跨章時也不用替換音源。手機瀏覽器和作業系統仍可能中斷背景音訊。

## 設定 Google 試算表同步

1. 開啟私人播放進度試算表，或建立一份空白的私人試算表，選「擴充功能 → Apps Script」。
2. 把 [Code.gs](google-apps-script/Code.gs) 貼入指令碼編輯器並儲存。從函式下拉選單選擇 `setup`，按「執行」並授權。它會建立「播放進度」分頁，並把密鑰存進指令碼屬性。
3. 開啟 Apps Script 的「專案設定 → 指令碼屬性」。複製 `SYNC_KEY`。
4. 選「部署 → 新增部署 → 網頁應用程式」。執行身分選「我」，存取權選「任何人」，複製以 `/exec` 結尾的部署網址。公開的是有密鑰驗證的端點，試算表本身維持私人。
5. 在電腦和手機開啟相同的聽書架網站，選「同步設定」，輸入同一組部署網址和密鑰。每台裝置匯入完全相同的 EPUB。
6. 暫停後切換裝置，點「同步這本書」確認最新位置。播放時會定期同步，手機背景可能暫停網路請求，解鎖回到網頁時會再次嘗試。

請把密鑰當作密碼保管。更換密鑰時，可刪除指令碼屬性 `SYNC_KEY`、重新執行 `setup` 並更新每台裝置的設定。若組織帳號禁止「任何人」部署，需使用允許這種部署的 Google 帳號。

## 選用 Google Cloud 語音

「開始朗讀」使用裝置的即時語音。若要挑 Google 的聲音，先完成以下設定，再於「鎖屏播放」選聲音、生成音檔。每次生成使用一種聲音。雲端合成會將所選段落送給 Google，依你的 Google Cloud 專案計費。建議先生成約 1 分鐘試聽。

1. 在 [Google Cloud Console](https://console.cloud.google.com/) 開啟有啟用計費的專案，啟用 [Cloud Text-to-Speech API](https://console.cloud.google.com/apis/library/texttospeech.googleapis.com)。記下專案編號和專案 ID。
2. 在試算表的 **擴充功能 → Apps Script** 貼上最新的 [Code.gs](google-apps-script/Code.gs)。到「專案設定」把 Apps Script 連到上述 Google Cloud 專案，使用專案編號。首次連結標準 Cloud 專案時，如 Google 要求設定 OAuth 同意畫面，依畫面設定並讓執行帳號能授權。
3. 在同一頁的「指令碼屬性」新增 `TTS_PROJECT_ID`，填入專案 **ID**。勾選在編輯器顯示 `appsscript.json`。在編輯器將 [appsscript.json](google-apps-script/appsscript.json) 裡的 `oauthScopes` 加入現有資訊清單，保留原本的其他設定。
4. 在編輯器執行 `authorizeCloudVoice`、授權，確認執行記錄成功取得聲音。使用既有同步部署時，選「部署 → 管理部署作業 → 編輯 → 新版本」，讓原網址更新到新版。
5. 回到「聽書架」，開一本書，選「載入 Google 聲音」，挑聲音後按「生成音檔」。台灣華語 EPUB 會查詢 Google 的 `cmn-TW` 聲音。播放進度仍可照原流程同步。

Google Cloud 權限由 Apps Script 在伺服端取得。網站只使用原本的同步密鑰，請勿公開密鑰。可在 Cloud Console 設定用量配額。 [Google 語音計費](https://cloud.google.com/text-to-speech/pricing)

## GitHub Pages

把「直接上傳github」資料夾內的檔案放到儲存庫根目錄。到儲存庫的 **Settings → Pages**，選 **Deploy from a branch**、`main`、`/(root)` 後儲存。網站不需編譯，依賴 CDN 提供的 EPUB 解壓縮和語音模型模組。

本機可用 `npx serve .` 開啟，或從 HTTPS 的 GitHub Pages 網址使用。請匯入自己的 EPUB 測試。
