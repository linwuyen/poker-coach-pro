# ♠️ 想高龍了 德撲訓練機

**Infinite Hand Generator · History v6 · Truth-constrained Decision Tutor**

繁體中文德州撲克決策訓練系統。產品現在只有一個核心行為：

> **一直打牌。每個 decision 自動記錄；下一手由系統依 truth、變化度、近期重複、漏點與複習需求自動選擇。**

線上版本：**https://linwuyen.github.io/poker-coach-pro/**

## Product model

正常玩家介面只保留：

```text
今天 → 訓練 → 進度
        ↓
Infinite Hand Generator
        ↓
Fold / Check / Call / Bet / Raise / Jam
        ↓
自動記錄 → 自動分析 → 自動選下一手
```

**真實牌局 / Hand History 匯入已退出產品 runtime。** 本產品不是 tracker，也不需要連接 PokerStars / GGPoker / 其他 poker client。

玩家不需要填 solver JSON、range provider、HH、confidence 或工程設定。正常訓練只做 poker decision。

## Cash / MTT 課程與測驗

「今天」和「訓練」頁可直接選修課程；先顯示符合桌型、有效籌碼與主題偏好的課數。Cash 策略課涵蓋開池、3-bet、防守、翻後、薄價值、抓詐唬、短碼、深碼與 9-max 多人底池；MTT 策略課涵蓋 10/15/20/30/40BB、Turn 決策與錦標賽效用，另有精確效用算術。精確算術題在選修清單中收成系列，一鍵練下一題。課數見下方題庫數量表。

策略課的前提在作答前顯示，屬條件式教學，不是完整solver範圍。每次MTT Hidden Exam在預設偏好下提供25道新數值題，平衡chip EV、ICM、衛星與立即PKO賞金。曝光過的題目不再算未見測驗；已曝光holdout只在到期時供複習。

ICM精確計算上限為16名仍有籌碼的玩家，必須保留完整名單；不以漏列玩家或未標示近似來避開上限。

概念參考：[有效深度](https://blog.gtowizard.com/how-stack-sizes-change-your-range/)、[阻擋與未阻擋牌](https://blog.gtowizard.com/blockers-unblockers-the-secret-to-picking-great-bluffs/)。新情境為自行編寫，沒有使用這些文章的solver輸出作為答案來源。

## Infinite Hand Generator

Generator 統一三種來源，並保留各自的證據限制：

1. **Production scenarios**
   - 核心情境、實戰策略課、Cash 精確算術題、MTT 效用算術與花色同構重現
   - 重複的數值輸入與花色同構不算獨立學習證據
   - 經 scenario semantic validator 驗證
2. **Strategy-equivalent variants**
   - 由每個 core scenario × 6 產生
   - 只做全域 suit permutation
   - 不擅自改 stack、position、bet size、range 或 board rank
3. **PokerBench pinned solver corpus**
   - 1,000 Preflop
   - 10,000 Postflop
   - pinned revision `52a402ba1cf00ca8f4138f8d6da278f6f9477bab`
   - Apache-2.0
   - 只使用 training partition

實際可訓練數量會小於 source inventory 總數，因為 generator 在出題前會依序套用：

```text
source inventory
  ↓
現金桌 / MTT、桌型、碼深、練習重點
  ↓
truth gate
  ↓
hidden holdout isolation
  ↓
exact presentation dedupe
  ↓
recent candidate cooldown
  ↓
recent decision-family cooldown
  ↓
source balancing + leak/review weighting
  ↓
下一手
```

### 題庫數量

下表由程式碼直接算出。缺少桌型的題目不會通過偏好篩選，所以「可練」數量小於來源總數。

<!-- stats:start -->
<!-- 由 `npm run readme:stats` 產生，請勿手動修改。 -->

| 項目 | 數量 |
| --- | --- |
| 題庫情境（含花色同構重現） | 294 |
| 宣告題族 | 206 |
| 核心情境 | 88 |
| 花色同構重現 | 64 |
| Cash 精確算術題／獨立數值輸入 | 64 / 48 |
| 策略課：Cash／MTT | 19 / 15 |
| MTT 效用算術練習 | 12 |
| 花色置換變式 | 528 |
| PokerBench 資料列：翻前／翻後 | 1,000 / 10,000 |
| 未標桌型、不進訓練池的情境 | 6 |
| 預設偏好、未載入 PokerBench 時可練：Cash | 406 手／119 題族 |
| 預設偏好、未載入 PokerBench 時可練：MTT | 191 手／53 題族 |

<!-- stats:end -->

### Truth gate

出題前檢查答案欄位與來源完整性；格式驗證不等於 solver 策略驗證：

- Curated scenario：每個 step 必須有一致且有效的 `bestAction`；人工策略題標示為未經 solver 驗證的條件式教學建議。
- Safe variant：全域花色置換繼承原題的建議與證據等級，不產生新的策略證據。
- PokerBench：`correctDecision` 必須明確存在於該 row 的 `availableMoves`，而且必須屬於 training partition。

沒有可靠 truth 的隨機組合 **不生成、不評分、不用附近 node 猜答案**。

### Benchmark isolation

Hidden benchmark 不拿來訓練：

- curated hidden holdout 排除；
- 從 hidden source 衍生的 528-pool variant 也排除；
- PokerBench sibling / holdout 排除。

修正公共牌可能改變 fingerprint 與 partition。考試另以穩定資料列身分檢查所有歷史曝光，並在提交時再次檢查；舊練習題不能因此變成未見考題。

### 去重與高變異

Generator 不是單純把題庫 shuffle。

`presentationFingerprint` 會把實際可見策略狀態編碼，包括：

- format / table size
- Hero position
- stack / blinds
- pre-action line
- exact hole cards
- street / board
- pot / SPR
- available action tree
- verified best action

完全相同 presentation 先 dedupe；另外記住最近 candidate 與 decision family，避免一直看到同一題或同一類題。

### Adaptive sampling

下一手不是純均勻亂數。概念上：

```text
P(next)
∝ source coverage
× novelty
× recent mistake weight
× due-review weight
× transfer value
```

目前 source target 約為：

- curated 45%
- safe variants 35%
- PokerBench 20%（只有動作標籤、回饋最弱，因此降為少數）

若 PokerBench 暫時無法下載，仍可使用符合偏好的本機題目。若嚴格篩選後無題，介面會顯示缺少的範圍，不會混入另一種賽制或未知條件。

## 高效學習層（Efficient learning）

`src/learning-engine/efficientLearning.ts` 在 adaptive selector 之前加一層 planner，以「概念」（skill）而非單一題族排程：

- **概念複習**：到期時改出同概念、**不同牌**的一手（排除花色同構與相同數字的題），答完以該 key 原本應得的排程結算原題。
- **先集中、後混合**：新概念先顯示 30 秒規則卡，接著連練同概念（最多 8 手或連對 4 手），之後才混入一般池。
- **帶走一句話**：解說最上方只放 `remember` 規則，其他細節收合；答錯的規則自動收進「我的規則本」。
- **流暢度**：答對但超過門檻（翻前 8 秒、翻後 15 秒）時，複習間隔不再拉長；進度頁顯示流暢度。
- **PokerBench 概念標籤**：依可見資訊（行動線、位置、牌面結構、是否面對下注）標示情境並給通用思考框架，明示不是該 row 的 solver 理由。
- **範圍格練習**：13×13 塗出整個開池範圍，以 1326 組合加權評分（對照作者教學開池表，二元、非 solver）。
- **實戰手牌速記**：30 秒記一手沒把握的牌與猶豫的概念，planner 每 3 手插入 1 手同概念題，每筆 6 個決策、14 天有效；不評分、不匯入 HH。
- **學習效率**：兩次 Hidden Exam 之間，每 10 分鐘訓練帶來的正確率百分點變化。

## 最佳解的語意

不同 source 的「最佳解」精度不同，UI/History 不混淆：

```text
PokerBench            → 資料集主動作標籤；不提供完整混合頻率或逐動作 EV
Curated scenario      → 條件式教學建議 / 已知輸入的精確算術
Safe generated variant→ 原題相同證據等級的花色變式
```

PokerBench 只提供主動作標籤；不同動作記為「與資料集主動作不同」，不能據此判定嚴重 EV 錯誤或心理模型錯誤。repo **不會假造缺失的 mixed frequency 或 per-action EV**。

有真實 per-action EV 的 scenario 才顯示 EV loss；只有 label 的 solver row 就只判斷 action label。

PokerBench 每個決策只顯示當前街可見的公共牌：Flop 3 張、Turn 4 張、River 5 張。解析、快取、分析、fingerprint 與考試共用此規則。來源為 6-max、起始 100 BB；目前有效籌碼未知，因此只在未限制碼深時納入，且不視為 MTT 資料。

## 現金桌與錦標賽課程

- 主畫面可切換並保存 Cash / MTT；候選題、複習與進度依賽制分開，並套用桌型、碼深與練習重點。來源缺少桌型時不通過桌型篩選。
- Cash 保留範圍標籤練習與 64 個精確算術題族。進步指標明列為「現金桌算術 EV 差距」，不代表實戰贏率。
- MTT 新增 12 題練習、8 題隔離評量，涵蓋 chip EV、ICM、衛星賽與立即賞金 PKO；每題列出完整籌碼、獎金、給定勝率與模型假設。這是對稱風險的效用比較，不是完整翻前範圍 solver，亦未模擬未來賞金或死錢。
- ICM 保留淘汰玩家已取得的獎金；無法判定多人淘汰順序時拒絕計算。MTT 效用依模型與單位分組，不併入現金桌 BB 指標。
- 複習以每題最新排程為準。轉移能力只計第一次有效曝光；重練、舊版污染紀錄及未完成考試不計。沒有評量樣本時顯示缺少證據。
- 理解驗證先收答案或跳過，再顯示解說、價格門檻與分析工具。

核心規則仍是：

> **fail toward Unknown, not fabricated precision**

## 自動學習迴圈

每次玩家做 action，History v6 自動保存可用欄位：

- decision family / scenario or solver row identity
- selected action / best action
- street / position
- reaction time
- correctness
- EV loss（只有來源真的提供時）
- review / unseen / delayed-review state
- truth provenance（solver row 時）

這些紀錄直接影響後續 sampling：錯得多、已到複習時間的 family 會增加權重；近期剛出現的 exact candidate / family 則降權或 cooldown。

## Player UI

### 今天

只回答：今天做了多少 decision、目前最大 leak、直接繼續下一手。

### 訓練

直接進 Infinite Hand Generator；不選 workbench、不填 confidence。

### 進度

只看：正確率、留存、transfer、mastery、最大 leak、最近 decisions。

## Advanced truth tools

部分純訓練 / truth 工具仍保留為非主流程 advanced routes，例如：

```text
#truth-ops
#postflop-truth
#strategy-surface
#solver-corpus
#solver-benchmark
#semantic-counterfactual
#decision-boundary
#boundary-map
#contrastive-trainer
#equity-workbench
#icm-workbench
#fgs-workbench
#experiment
#effectiveness
#skill-graph
#calibration
```

它們不是正常玩家 workflow；Infinite Hand Generator 才是產品主入口。

以下 real-game runtime routes 已移除，不再提供 HH / 外部牌局 workflow：

```text
#hand-history
#production-ops
#evidence-ops
#production-intelligence
#tournament-context
```

## Production baseline

- Production source：`main`
- Web：GitHub Pages / PWA
- Runtime：Node.js 24+ / npm 11
- History：schema v6
- 題庫數量：見「題庫數量」表（由 `npm run readme:stats` 產生，`npm run check` 會驗證是否同步）
- Bundle budget：每個 JS chunk < 500 KiB
- 儲存：訓練紀錄存在瀏覽器 IndexedDB（每筆決策一筆紀錄），上限是瀏覽器給網域的額度，通常遠大於 localStorage 的約 5,000 筆。首次啟動會自動把舊的 localStorage 紀錄搬過去；無法使用 IndexedDB 時退回 localStorage。寫入失敗會明確提示，既有紀錄不受影響；「設定 → 資料與備份」可匯出、匯入與清除。

## Local development

```bash
npm ci
npm run check
npm run build:web
npm run check:bundle
npm run e2e:browser
```

Development server：

```bash
npm run dev
```

## Architecture contracts

- [`docs/INFINITE_HAND_GENERATOR.md`](docs/INFINITE_HAND_GENERATOR.md)
- [`docs/DATA_TRUST_CONTRACT.md`](docs/DATA_TRUST_CONTRACT.md)
- [`docs/VOLUME_FIRST_PRODUCT_MODEL.md`](docs/VOLUME_FIRST_PRODUCT_MODEL.md)

North star：

> **不是做更多工具，而是讓玩家能打大量、多變、可驗證最佳解的 decision，系統在背景自動完成剩下所有學習工作。**
