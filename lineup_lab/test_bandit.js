'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const policy = require('../static/lineup-policy.js')
const {reward, update} = require('./bandit.js')

// 人工算例。只用两个非零特征核对单步公式，不读取对局或写入模型文件。
const zero = Object.fromEntries(Object.keys(policy.baseline).map(k => [k, 0]))
const file = {schema: policy.schema, name: '公式测试', snapshot: 'test', weights: {...zero, coverage: 0.5}}
const draft = {
  schema: 'vcircle.decision@1', snapshot: 'test', source: 'rule',
  context: {count: 3}, action: {lead: 0}, x: {...zero, objective: 1, coverage: 1}, outcome: null,
}
const observed = result => ({...draft, adopted: true, outcome: {source: 'observed', result}})

test('实战胜平负与采用标记，缺失标签不折算成输或平', () => {
  assert.equal(reward(observed('win')), 1)
  assert.equal(reward({...observed('draw'), source: 'model'}), 0)
  assert.equal(reward(observed('loss')), -1)
  assert.equal(reward({...observed('win'), adopted: false}), null)
  assert.equal(reward({...draft, outcome: observed('loss').outcome}), null)
  assert.equal(reward(observed(null)), null)
  assert.equal(update(file, {...draft, adopted: true}, 1), null)
})

test('规则评分、模拟结果及错误记录不能作为实战反馈', () => {
  const win = observed('win')
  assert.throws(() => reward({...win, outcome: {source: 'simulated', result: 'win'}}), /实战/)
  assert.throws(() => reward({...win, outcome: {source: 'rule', result: 98}}), /实战/)
  assert.throws(() => reward(observed('toString')), /win/)
  assert.throws(() => reward({...win, adopted: 'true'}), /布尔/)
  assert.throws(() => reward({...win, source: 'simulated'}), /决策/)
  assert.throws(() => reward({...win, action: {}}), /决策/)
  assert.throws(() => reward({...win, schema: 'old'}), /决策/)
})

test('单步归一化线性回归与推理端共用权重格式，输入保持原样', () => {
  const win = observed('win')
  const before = JSON.stringify({win, file})
  const result = update(file, win, 0.75)
  // 预测 1/2，残差 1/2，每项增量 (3/4 × 1/2) ÷ (1+2) = 1/8。
  assert.equal(result.prediction, 0.5)
  assert.equal(result.reward, 1)
  assert.deepEqual(result.model.weights, {...zero, coverage: 0.625, objective: 0.125})
  assert.deepEqual(policy.model(result.model, win.snapshot), result.model)
  assert.equal(JSON.stringify({win, file}), before)
})

test('拒绝跨快照、无效模型、非法步长和越界或夹带赛后信息的特征', () => {
  const win = observed('win')
  assert.throws(() => update(file, {...win, snapshot: 'new'}, 1), /快照/)
  assert.throws(() => update({...file, weights: zero}, win, 1), /权重/)
  assert.throws(() => update(file, win, 0), /步长/)
  assert.throws(() => update(file, win, Infinity), /步长/)
  assert.throws(() => update(file, {...win, x: {...win.x, outcome: 1}}, 1), /特征/)
  assert.throws(() => update(file, {...win, x: {...win.x, coverage: 4/3}}, 1), /特征/)
  assert.throws(() => update(file, {...win, x: {...win.x, fit: NaN}}, 1), /特征/)
})
