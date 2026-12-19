# ADR-0193：全局默认以官方来源优先于本地 NFO，核查分歧按链首自动结算

[English](../../adr/0193-official-sources-lead-local-nfo-and-settle-by-chain.md) · **简体中文**

- 状态：已采纳
- 日期：2026-12-19
- 修订：[ADR-0038](0038-field-priority-chain-settles-dissent.md)（字段优先级链中官方来源排在 `local_nfo` 之前）、[ADR-0139](0139-verification-differences-settle-by-rule.md)（本地 NFO 与官方分歧、官方间分歧以及演员/厂牌/系列核查差异按官方优先级链首自动覆盖，并支持整批撤回）

## 背景

ADR-0038 把 `local_nfo` 排在字段优先级链最前，ADR-0139 把「本地 NFO 与官方来源说法不一」「多个官方来源说法不一」「演员、厂牌与系列的官方异议」留在人工复核队列。

在实际馆藏中，大量影片附带的 `.nfo` 来自外部旧刮削器（常见带番号前缀的机翻标题或过期信息）。联网核查命中官方来源后，这批记录因存在 `local_nfo` 而全部进入「元数据字段」人工复核，形成上千条需要逐条确认的待办。

用户决定调整为全局默认策略：所有元数据字段均以官方来源优先于 `local_nfo`，核查差异不再因此要求人工复核，多个官方来源存在分歧时按官方优先级链首自动胜出。

## 决策

**一、来源优先级链改为官方高于本地 NFO。** `metadata_policy` 中的层级由高到低调整为：

1. 字段级例外与有码标签首选来源（`FIELD_SOURCE_PRIORITY`、`preferred_tag_source`）；
2. 官方来源（`CHAIN_OFFICIAL`，含 `official_mirror`）；
3. 本地 NFO（`CHAIN_LOCAL_NFO`）；
4. 首选社区来源（`javdb`）；
5. 其余社区来源；
6. 兜底来源（`javbus`）。

本地 NFO 仍高于社区来源，继续在无官方来源时补空；用户手动编辑或人工复核写入的字段（`user:`、`review:`）保持最高保护，不被自动覆盖。

**二、核查差异按官方优先级链首自动覆盖全部字段。** `verification_outcome` 结算核查差异时：

- `local_nfo` 与官方来源存在差异时，不再返回 `adr-0139-nfo-dissent` 交人工，而是由链首官方来源自动覆盖；
- 多个官方来源给出不同取值时，按官方优先级链首（`FIELD_SOURCE_ORDER`）自动胜出；仅同一官方来源自相矛盾时仍交人工；
- 自动覆盖范围扩展到全部核查字段（`title`、`original_title`、`release_date`、`performers`、`studio`、`series`）；标签继续沿用并集补全；
- 番号身份核验（`_auto_apply_targets`、韩国 MIB 限制）与日期式番号校验保持不变。

**三、实体关联覆盖同样支持整批撤回（ADR-0052）。** `_land_verification` 在覆盖 `performers`、`studio`、`series` 时，除记录 `previous` 旧值外，同步在 `review_decision.note` 中保存被替换的抓取关联（`previous_links`）、演员标签（`previous_tags`）与本次新建的实体编号（`created_entity_ids`）。撤回时按快照还原关联与标签，并仅在新建实体无任何外键引用时清理它；之后被人工改过的资产保持不动。

**四、存量由升级补修自动结算。** `upgrade_rules.VERIFICATION_SETTLEMENT` 递增至 `2`，升级后后台补修对带 `requires_review` 标记的存量候选按新判据重跑一次结算，自动消化积压的核查复核项。

## 理由

- 外部工具生成的 `.nfo` 往往是历史抓取值而非人工精校结果，将其压在发行方官方资料之上会持续制造大规模复核积压；
- 人工真正修改或复核过的字段已有 `user:` / `review:` 归属保护，无需再借 `local_nfo` 阻挡官方更新；
- 补齐 `performers`、`studio`、`series` 的关联快照与孤儿实体清理后，全部自动覆盖继续满足 ADR-0052 可整批撤回的门槛，并直接接入既有复核页撤回入口（ADR-0141）。

## 后果

- 复核页「元数据字段」队列中因 `local_nfo` 与官方冲突、官方源间冲突、实体字段官方异议滞留的条目将自动结算并移出队列；
- 依赖旧 NFO 显示中文标题的资产，在官方覆盖后会恢复为官方原标题（旧值留在决定快照中，可在复核页「自动写入的资料」或 `scripts/revert_auto_landing.py` 按批撤回）；
- 老用户升级后无需手动操作，后台升级补修会在备份账本后自动完成存量结算。
