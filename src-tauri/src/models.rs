// ============================================
// 数据模型：与前端 JSON 结构一一对应（serde）
// 金额统一以「分」(i64) 存储，serde 序列化为「元」浮点数
// 供前端直接使用（前端保持元单位计算）
// ============================================

use serde::{Deserialize, Serialize};

/// 金额：内部存分，序列化为元（浮点）
#[derive(Clone, Copy, Debug, Default)]
pub struct Cents(pub i64);

impl Serialize for Cents {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_f64(self.0 as f64 / 100.0)
    }
}

impl<'de> Deserialize<'de> for Cents {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let v = f64::deserialize(deserializer)?;
        Ok(Cents((v * 100.0).round() as i64))
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct AppState {
    pub version: i64,
    pub debts: Vec<Debt>,
    pub settings: Settings,
    pub cards: Vec<Card>,
    /// 借出款（应收账款）：借出/收回与记账联动
    pub receivables: Vec<Receivable>,
    pub ledger: Ledger,
    /// 旧版字段：M1 原样透传保留，M2+ 再逐步迁入 Rust
    pub transactions: Vec<serde_json::Value>,
    pub assets: Vec<serde_json::Value>,
}

// ============================================
// 负债
// ============================================

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Debt {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub principal: Cents,
    pub original_principal: Cents,
    pub monthly_payment: Cents,
    pub first_month_payment: Option<Cents>,
    pub start_offset: i64,
    pub remaining_periods: i64,
    pub due_day: i64,
    pub note: String,
    pub paid_history: Vec<PaidEntry>,
    /// 借呗等先息后本债务的逐期精确金额表
    pub schedule: Option<Vec<ScheduleItem>>,
    /// 是否参与还款日自动记账联动（M4 启用）
    pub auto_record: bool,
}

impl Default for Debt {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            kind: "其他".into(),
            principal: Cents(0),
            original_principal: Cents(0),
            monthly_payment: Cents(0),
            first_month_payment: None,
            start_offset: 0,
            remaining_periods: 0,
            due_day: 5,
            note: String::new(),
            paid_history: Vec::new(),
            schedule: None,
            auto_record: true,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct PaidEntry {
    pub date: String,
    pub amount: Cents,
}

impl Default for PaidEntry {
    fn default() -> Self {
        Self { date: String::new(), amount: Cents(0) }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleItem {
    /// 还款月份，如 "2026-12"
    pub month: String,
    /// 该期含息还款额（元）
    pub amount: Cents,
}

// ============================================
// 资产卡片
// ============================================

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Card {
    pub id: String,
    pub name: String,
    pub bank: String,
    /// debit | credit
    pub card_type: String,
    /// 当前余额（可为负：信用卡欠款）
    pub balance: Cents,
    pub credit_limit: Option<Cents>,
    pub color: String,
    pub hidden: bool,
}

// ============================================
// 记账账本（独立于负债，M2 开放编辑）
// ============================================

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Ledger {
    pub entries: Vec<LedgerEntry>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct LedgerEntry {
    pub id: String,
    pub date: String,
    pub time: String,
    /// expense | income | transfer
    pub entry_type: String,
    pub amount: Cents,
    pub category: String,
    pub note: String,
    pub card_id: Option<String>,
    /// 关联债务 id（联动关键）
    pub debt_id: Option<String>,
    /// 关联借出款 id（借出/收回联动）
    pub receivable_id: Option<String>,
    /// 自动记账来源，如 "salary:s1"、"debt-due"
    pub auto_source: Option<String>,
    pub created_at: String,
}

// ============================================
// 借出款（应收账款）
// ============================================

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Receivable {
    pub id: String,
    /// 借款人姓名
    pub name: String,
    /// 总借出金额
    pub principal: Cents,
    /// 当前未还金额
    pub outstanding: Cents,
    pub note: String,
    /// 借出/收回流水（M2+ 记账联动写入）
    pub records: Vec<ReceivableRecord>,
    pub hidden: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ReceivableRecord {
    pub date: String,
    /// lend | collect
    pub record_type: String,
    pub amount: Cents,
    pub note: String,
    pub ledger_entry_id: Option<String>,
}

// ============================================
// 设置
// ============================================

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    // 旧版测算字段（TabProfile 沿用）
    pub monthly_income: Cents,
    pub monthly_expense: Cents,
    pub didi_income: Cents,
    pub initial_savings: Cents,
    pub emergency_reserve: Cents,
    pub start_date: String,
    pub strategy: String,
    /// 旧版字段：原样透传
    pub monthly_income_overrides: serde_json::Value,
    pub fixed_fees: Vec<FixedFee>,
    /// 多套定时收入规则（工资、滴滴等，M5 启用调度）
    pub salary_rules: Vec<SalaryRule>,
    /// 自动扣款规则（包月会员等固定支出，M5 启用调度）
    pub auto_deductions: Vec<AutoDeduction>,
    /// 联动设置（M4 启用）
    pub linkage: Linkage,
    /// light | dark | auto
    pub theme: String,
    pub backup: Backup,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct FixedFee {
    pub id: String,
    pub name: String,
    pub amount: Cents,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct SalaryRule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub pay_day: i64,
    pub amount: Cents,
    pub card_id: String,
    pub category: String,
    /// true=通知确认后写入；false=自动写入
    pub need_confirm: bool,
    /// 备注（如「2月11日起可能上调」）
    pub note: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct AutoDeduction {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    /// 每月几号扣款
    pub day: i64,
    pub amount: Cents,
    pub card_id: String,
    pub category: String,
    /// 固定金额默认全自动写入；true 时走通知确认
    pub need_confirm: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Linkage {
    /// auto | confirm | remind-only
    pub debt_auto_record: String,
    pub reminder_days_before: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Backup {
    pub auto_enabled: bool,
    pub last_backup: Option<String>,
}
