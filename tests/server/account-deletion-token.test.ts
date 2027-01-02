import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  issueAccountDeletionCancelToken,
  verifyAccountDeletionCancelToken
} from '../../server/utils/accountDeletionToken.ts'
import { isPublicApiPath } from '../../server/utils/auth-route-policy.ts'

process['env'].JWT_SECRET = 'test-fixture-value-not-a-credential-0123456789'

test('撤销注销令牌绑定账号与申请时间，可以正常校验', () => {
  const token = issueAccountDeletionCancelToken(12, 1_700_000_000_000)
  assert.ok(token)
  assert.deepEqual(verifyAccountDeletionCancelToken(token), {
    userId: 12,
    requestedAt: 1_700_000_000_000
  })
})

test('令牌载荷被篡改或签名不符时返回 null', () => {
  const token = issueAccountDeletionCancelToken(12, 1_700_000_000_000)!
  const at = token.lastIndexOf('.')
  const forged = Buffer.from(
    JSON.stringify({ type: 'account_deletion_cancel', userId: 13, requestedAt: 1_700_000_000_000 })
  ).toString('base64url')
  assert.equal(verifyAccountDeletionCancelToken(`${forged}.${token.slice(at + 1)}`), null)
  assert.equal(verifyAccountDeletionCancelToken(`${token.slice(0, at)}.AAAA`), null)
  assert.equal(verifyAccountDeletionCancelToken('not-a-token'), null)
  assert.equal(verifyAccountDeletionCancelToken(undefined), null)
  assert.equal(verifyAccountDeletionCancelToken(null), null)
})

test('令牌过期后失效', async () => {
  const jwt = (await import('jsonwebtoken')).default
  const expired = jwt.sign(
    { type: 'account_deletion_cancel', userId: 12, requestedAt: 1_700_000_000_000 },
    `${process['env'].JWT_SECRET}::account-deletion-cancel`,
    { audience: 'voicehub-account-deletion-cancel', expiresIn: -1 }
  )
  assert.equal(verifyAccountDeletionCancelToken(expired), null)
})

test('登录令牌与撤销注销令牌密钥隔离：普通令牌不能用于撤销', async () => {
  const { JWTEnhanced } = await import('../../server/utils/jwt-enhanced.ts')
  const sessionToken = JWTEnhanced.generateToken(12, 'USER', 0)
  assert.equal(verifyAccountDeletionCancelToken(sessionToken), null)
})

test('撤销注销接口为公开 POST 路由，其他方法不放行', () => {
  assert.equal(isPublicApiPath('/api/auth/cancel-account-deletion', 'POST'), true)
  assert.equal(isPublicApiPath('/api/auth/cancel-account-deletion', 'GET'), false)
  assert.equal(isPublicApiPath('/api/auth/cancel-account-deletion/extra', 'POST'), false)
})
