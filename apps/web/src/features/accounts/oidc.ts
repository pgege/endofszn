import { InMemoryWebStorage, UserManager, WebStorageStateStore } from 'oidc-client-ts'
import { api } from '@/lib/api-client'
import type { Audience, AuthConfig } from '@/lib/accounts'

export const SIGNED_OUT_RETURN_KEY = 'endofszn:signed-out-return'

const managers = new Map<Audience, UserManager>()

export function userManager(config: AuthConfig, audience: Audience) {
  let manager = managers.get(audience)
  if (!manager) {
    const settings = config.audiences[audience]
    manager = new UserManager({
      authority: settings.issuer,
      client_id: settings.clientId,
      redirect_uri: `${config.accountsOrigin}/auth/${audience}/callback`,
      response_type: 'code',
      scope: settings.scopes,
      loadUserInfo: false,
      automaticSilentRenew: false,
      userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
      stateStore: new WebStorageStateStore({ store: window.sessionStorage }),
    })
    managers.set(audience, manager)
  }
  return manager
}

export async function providerSignOutUrl(config: AuthConfig, audience: Audience): Promise<string> {
  const settings = config.audiences[audience]
  const signedOut = `${config.accountsOrigin}/auth/signed-out`
    if (settings.logoutUrl) {
      const url = new URL(settings.logoutUrl)
      url.searchParams.set('client_id', settings.clientId)
      url.searchParams.set('logout_uri', signedOut)
      url.searchParams.set('post_logout_redirect_uri', signedOut)
      return url.toString()
    }
  const endpoint = await userManager(config, audience).metadataService.getEndSessionEndpoint()
  if (!endpoint) {
    return signedOut
  }
  const url = new URL(endpoint)
  url.searchParams.set('client_id', settings.clientId)
  url.searchParams.set('post_logout_redirect_uri', signedOut)
  return url.toString()
}

export type ReturnTarget = { url: string; label: string }

export async function resolveReturnTarget(
  config: AuthConfig,
  audience: Audience,
  value: string | null,
): Promise<ReturnTarget | null> {
  if (!value) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const allowHttp = config.accountsOrigin.startsWith('http:')
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) return null
  if (audience === 'merchant') {
    return url.origin === config.adminOrigin ? { url: url.toString(), label: 'your dashboard' } : null
  }
  try {
    const store = await api.get<{ name: string }>('/api/storefront', { host: url.host }, { skipUnauthorizedCallback: true })
    return { url: url.toString(), label: store.name }
  } catch {
    return null
  }
}
