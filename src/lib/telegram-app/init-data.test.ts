import { describe, expect, it } from 'vitest';
import { signInitData, verifyInitData } from './init-data';

const TOKEN = '123456:TEST-token';
const NOW = 1_800_000_000;
const user = JSON.stringify({ id: 42, first_name: 'Mario' });

describe('verifyInitData', () => {
  it('accetta i dati firmati da Telegram e restituisce la persona', () => {
    const data = signInitData({ auth_date: String(NOW - 60), query_id: 'AAA', user }, TOKEN);
    expect(verifyInitData(data, TOKEN, NOW)).toEqual({ ok: true, user: { id: 42, firstName: 'Mario' }, authDate: NOW - 60 });
  });

  it('rifiuta una firma fatta con un altro token o con un campo cambiato', () => {
    const data = signInitData({ auth_date: String(NOW), user }, 'altro:token');
    expect(verifyInitData(data, TOKEN, NOW)).toEqual({ ok: false, reason: 'bad_hash' });
    const good = signInitData({ auth_date: String(NOW), user }, TOKEN);
    const tampered = good.replace(encodeURIComponent('"id":42'), encodeURIComponent('"id":43'));
    expect(tampered).not.toBe(good);
    expect(verifyInitData(tampered, TOKEN, NOW).ok).toBe(false);
  });

  it('rifiuta dati troppo vecchi o dal futuro', () => {
    expect(verifyInitData(signInitData({ auth_date: String(NOW - 13 * 3600), user }, TOKEN), TOKEN, NOW)).toEqual({ ok: false, reason: 'expired' });
    expect(verifyInitData(signInitData({ auth_date: String(NOW + 3600), user }, TOKEN), TOKEN, NOW)).toEqual({ ok: false, reason: 'expired' });
  });

  it('rifiuta stringhe vuote, senza hash o senza persona', () => {
    expect(verifyInitData('', TOKEN, NOW).ok).toBe(false);
    expect(verifyInitData('auth_date=1', TOKEN, NOW)).toEqual({ ok: false, reason: 'bad_hash' });
    expect(verifyInitData(signInitData({ auth_date: String(NOW) }, TOKEN), TOKEN, NOW)).toEqual({ ok: false, reason: 'no_user' });
    expect(verifyInitData(signInitData({ auth_date: String(NOW), user }, TOKEN), '', NOW).ok).toBe(false);
  });
});
