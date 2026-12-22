# 2.4 GHz 藍牙 AFH × Wi-Fi 韌體共存實測模擬器

面試用的互動式射頻實驗台示範：以**封閉有線 Wi-Fi 迴路**搭配**筆電藍牙空中輻射**，展示韌體通知藍牙自動讓頻（AFH）後，2.4 GHz 頻譜上的凹槽如何對準 AP 頻道。

**線上演示（GitHub Pages）：**  
https://viperwick.github.io/bt-afh-coex-simulator/

本專案是純靜態網頁（根目錄 `index.html`），沒有建置步驟。倉庫啟用 Pages（`main` 分支／根目錄，或 GitHub Actions）後即可直接提供服務。

## 這在示範什麼

2.4 GHz ISM 上，WLAN 與 Bluetooth Classic 共用 2400–2483.5 MHz。BT 以 1 MHz 跳頻走 79 個頻道（2402–2480 MHz）。若韌體把目前 AP 頻道（含 guard）通知藍牙主控，AFH 地圖會把那些 hop 標成避開，頻譜儀上就會出現對應的凹槽。

此模擬器刻意做成**混合量測架構**，避免空中 Wi-Fi 能量蓋住藍牙跳頻：

1. **Wi-Fi AP** 與 **DUT 筆電 Wi-Fi 卡**兩端拆天線，改 SMA／同軸線。
2. 中間經過 **1 對 2 功率分配器（Power Splitter／耦合分接）**，多餘埠接 **50Ω**。
3. 這是**封閉有線迴路**：沒有空中 Wi-Fi 輻射。
4. 筆電 **藍牙晶片**仍走 **筆電天線**，只輻射 BT。
5. **頻譜分析儀**用接收天線做 OTA，畫面裡的能量是藍牙 hop；AP 頻道只畫**虛線參考框**，不會畫假的 Wi-Fi 包絡。

## 操作

| 控件 | 作用 |
| --- | --- |
| AP 連線頻道 Ch 1／6／11／未連線 | 20 MHz 中心 2412／2437／2462 MHz；40 MHz 中心 2422／2447／2452 MHz |
| 20／40 MHz | 改變讓頻寬度與參考框 |
| Average／Max Hold | Average 為平滑琥珀金平台（約 −46 dBm、凹槽約 48 dB）；Max Hold 為亮黃峰值包絡（約 −32 dBm、凹槽約 62 dB） |
| 韌體通知 BT 自動讓頻（AFH） | 開啟時出現凹槽；關閉時箭頭變紅虛線、深度 0 dB（無凹槽） |
| 顯示 AP 頻道參考框 | 只標 WLAN 佔用區，不是輻射訊號 |
| 疊加即時跳頻 | 綠色 Clear/Write hop |
| 重置 Average／清除 Max Hold | 重新收斂或重堆包絡 |
| 暫停畫面 | 凍結掃描 |

SPAN 固定 **100.0 MHz**（START 2400.0 / STOP 2500.0）。BT 上限以虛線標在 **2480 MHz**。下方 waterfall 與 79 ch 狀態列對齊同一頻率軸。

## 本地預覽

在專案根目錄啟動任意靜態伺服器即可，例如：

```bash
python3 -m http.server 8080
```

瀏覽器開啟 `http://127.0.0.1:8080/`。

## 檔案

- `index.html` — 頁面與實驗台 SVG 示意圖
- `styles.css` — 深色儀器風格
- `app.js` — 401-bin 頻譜、Average／Max Hold、waterfall、AFH 地圖
- `favicon.svg` — 圖示

這是教學用互動模擬，不是實驗室原始量測檔，也未使用任何特定廠牌儀器或產品名稱。
