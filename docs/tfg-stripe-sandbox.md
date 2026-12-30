# The Forest Gym 新規カード入会のStripeテスト

スタッフ予定の見学予約から、Stripe Checkoutでテストカードを登録できます。A-nauts OSがStripe APIで登録と同意を確認し、入会計算書の初期費用と最長3か月分の会費をテスト台帳に記録します。決済日は日本時間です。期日が来た分はApps Scriptから1件ずつ手動でテスト決済します。

## 検証環境を用意する

1. 検証用のA-nauts OS Apps Scriptに `gas/97_TfgStripePayments.gs`、`gas/97_TfgStripeSandboxEnrollment.gs`、`gas/97_TfgStripeSandboxCharges.gs`、対応するルーターと入会計算の差分を反映します。`CampaignCalculationRules` は既存どおり `admin/campaign-calculation-rules.js` をサーバー側にも配置します。検証用のスタッフ認証と架空の八千代緑が丘店の見学予約を用意します。
2. 管理画面の検証用コピーにこの変更を反映し、コピーの `admin/admin.js` の `API_URL` を検証用のApps Script WebアプリURLに変更します。公開中の管理画面URLからは操作しません。
3. Stripeのテスト環境の公開情報に利用規約URLを設定します。カード登録にはStripe標準のホスト型Checkoutを使います。[Checkoutの同意設定](https://docs.stripe.com/payments/checkout/customization/policies#collect-a-terms-of-service-agreement)
4. 検証用Apps Scriptのスクリプト プロパティに次の値を設定します。台帳の2タブは初回に作成されます。

| プロパティ | 設定値 |
| --- | --- |
| `TFG_STRIPE_SANDBOX_ENABLED` | `true`。未設定時は従来の入会受付が有効 |
| `TFG_STRIPE_SANDBOX_SECRET_KEY` | Stripeのテスト秘密鍵 `sk_test_…`、またはCustomers・Checkout Sessions・SetupIntents・PaymentIntentsに必要な権限を持つテスト制限付きキー `rk_test_…` |
| `TFG_STRIPE_SANDBOX_SPREADSHEET_ID` | テスト台帳専用に作成したスプレッドシートのID |
| `TFG_STRIPE_SANDBOX_RETURN_URL` | Checkout終了後に表示する検証用のHTTPSページ。クエリやフラグメントを含めない |

## 動作を確認する

1. スタッフ予定で架空の見学予約を開き、入会対象・プラン・利用開始日を選びます。カードを選択し、「Stripeでテストカード登録」を押して、表示されたリンクを開きます。
2. Stripeのテスト用カード情報を入力し、表示された請求日・金額と利用規約を確認します。A-nauts OSに戻って「カード登録結果を確認」を押し、入会計算書と請求予定が一致することを確認します。入会会員マスターへの登録とGmail下書き作成は従来の本番入会経路にあります。[Stripeテストカード](https://docs.stripe.com/testing)
3. `TFG_Stripe_Test_Charges` タブに初期費用と会費が並びます。0円は `WAIVED` として記録されます。当日中に決済まで試す場合は、初期費用のある通常プランで入会します。
4. デプロイ所有者がApps Scriptエディターで `runTfgStripeSandboxDueCharges` を実行すると、期日到来分を1件処理します。テスト台帳の `PAID`、`FAILED` または `REQUIRES_ACTION` とStripeテスト環境の決済結果を照合します。同じ行の処理を再開する際は記録済みのPaymentIntentを照会します。

この段階で扱う金額は、入会計算書に表示された範囲です。毎月の請求生成・休退会による変更・本人認証が必要な会員への案内・既存会員の移行は本番切替に向けた次の工程です。
