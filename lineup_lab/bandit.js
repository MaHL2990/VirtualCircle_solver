'use strict'

// 只处理一条赛前决策及其已核对的结果。无读写、随机探索或自动训练。
const policy = require('../static/lineup-policy.js')
const keys = Object.keys(policy.baseline)
const rewards = Object.freeze({win: 1, draw: 0, loss: -1})
const record = x => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length > 0

function reward(decision) {
  if (!record(decision) || decision.schema !== 'vcircle.decision@1' ||
      typeof decision.snapshot !== 'string' || !decision.snapshot.trim() ||
      !['rule', 'model'].includes(decision.source) || !record(decision.context) || !record(decision.action))
    throw Error('请提供含角色快照、赛前条件和推荐动作的决策记录。')
  const {adopted, outcome} = decision
  if (adopted !== undefined && typeof adopted !== 'boolean') throw Error('采用标记必须为布尔值。')
  if (outcome == null) return null
  if (!record(outcome) || outcome.source !== 'observed') throw Error('只接受核对过的实战结果。')
  if (outcome.result == null) return null
  if (typeof outcome.result !== 'string' || !Object.hasOwn(rewards, outcome.result))
    throw Error('实战结果仅支持 win、draw 或 loss。')
  return adopted === true ? rewards[outcome.result] : null
}

// 归一化最小均方更新。缺失反馈不参与拟合，平局的零奖励仍是有效反馈。
function update(file, decision, rate) {
  const target = reward(decision)
  if (target === null) return null
  const current = policy.model(file, decision.snapshot)
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1) throw Error('步长须大于 0 且不超过 1。')
  const {x} = decision
  if (!record(x) || Object.keys(x).length !== keys.length || !keys.every(k =>
    Object.hasOwn(x, k) && Number.isFinite(x[k]) && x[k] <= 1 && x[k] >= (k === 'growth' ? -1 : 0)
  ) || ![1/3, 2/3, 1].includes(x.coverage)) throw Error('赛前特征不完整或超出范围。')
  const prediction = policy.value(current.weights, x)
  const step = rate * (target - prediction) / (1 + policy.value(x, x))
  const weights = Object.fromEntries(keys.map(k => [k, current.weights[k] + step * x[k]]))
  const model = policy.model({...current, weights}, decision.snapshot)
  return {reward: target, prediction, model}
}

module.exports = {reward, update}
