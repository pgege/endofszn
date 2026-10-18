import { useCallback } from 'react';
import { apiUrl } from '../config.js';

let accountsOrigin: Promise<string> | null = null;

function loadAccountsOrigin(): Promise<string> {
  accountsOrigin ??= fetch(apiUrl('/api/auth/config'), { credentials: 'include' })
    .then(response => response.json() as Promise<{ accountsOrigin: string }>)
    .then(config => config.accountsOrigin)
    .catch(error => {
      accountsOrigin = null;
      throw error;
    });
  return accountsOrigin;
}

export async function signInUrl(returnUrl: string): Promise<string> {
  return `${await loadAccountsOrigin()}/signin?${new URLSearchParams({ audience: 'shopper', return: returnUrl })}`;
}

export function useSignIn() {
  return useCallback(async (returnUrl: string = window.location.href) => {
    window.location.assign(await signInUrl(returnUrl));
  }, []);
}
