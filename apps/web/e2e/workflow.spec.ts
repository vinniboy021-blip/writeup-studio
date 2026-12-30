// SPDX-License-Identifier: MIT
import { createHmac } from 'node:crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';

const password = 'e2e-test-password-secure-01';

function base32(input: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of input.replace(/=+$/, '').toUpperCase())
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function totp(secret: string, stepOffset = 0) {
  const counter = Math.floor(Date.now() / 30000) + stepOffset;
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hash = createHmac('sha1', base32(secret)).update(message).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const value = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(value).padStart(6, '0');
}
async function registerViaApi(request: APIRequestContext, email: string) {
  const response = await request.post('/api/v1/auth/register', { data: { email, name: 'Fluxo E2E', password } });
  expect(response.status()).toBe(201);
  return (await response.json()).csrf_token as string;
}

test.describe('Fluxo principal', () => {
  test('writeup com evidência, exportação e visualização na interface', async ({ page }) => {
    const email = `flow-${Date.now()}@example.org`;
    const csrf = await registerViaApi(page.request, email);
    const headers = { 'X-CSRF-Token': csrf };

    const created = await page.request.post('/api/v1/writeups', { headers, data: { title: 'Writeup E2E do fluxo' } });
    expect(created.status()).toBe(201);
    const writeup = await created.json();

    const upload = await page.request.post('/api/v1/evidences', {
      headers,
      multipart: {
        file: { name: 'saida.txt', mimeType: 'text/plain', buffer: Buffer.from('flag{e2e}\n') },
        origin: 'terminal local',
      },
    });
    expect(upload.status()).toBe(201);
    const evidence = await upload.json();
    expect(evidence.sha256).toHaveLength(64);

    const linked = await page.request.post(`/api/v1/writeups/${writeup.id}/evidences`, {
      headers,
      data: { evidence_id: evidence.id, expected_version: writeup.version },
    });
    expect(linked.status()).toBe(201);

    const exported = await page.request.post(`/api/v1/writeups/${writeup.id}/exports`, {
      headers,
      data: { format: 'markdown', include_evidences: true },
    });
    expect(exported.status()).toBe(202);
    const job = await exported.json();
    let status = job.status;
    for (let i = 0; i < 20 && status !== 'completed'; i++) {
      await page.waitForTimeout(500);
      status = (await (await page.request.get(`/api/v1/exports/${job.id}`)).json()).status;
    }
    expect(status).toBe('completed');
    const download = await page.request.get(`/api/v1/exports/${job.id}/download`);
    const markdown = await download.text();
    expect(markdown).toContain('Writeup E2E do fluxo');
    expect(markdown).toContain('saida.txt');
    expect(markdown).toContain(evidence.sha256);

    await page.goto(`/#writeups/${writeup.id}`);
    await expect(page.getByLabel('Título do writeup')).toHaveValue('Writeup E2E do fluxo', { timeout: 20000 });
    await page.getByText('Evidências associadas ao documento').click();
    await expect(page.locator('article.evidence-link strong', { hasText: 'saida.txt' })).toBeVisible();
  });

  test('ativa 2FA, sai e entra com o código', async ({ page }) => {
    const email = `mfa-${Date.now()}@example.org`;
    await registerViaApi(page.request, email);
    await page.goto('/#settings');
    await page.getByLabel('Senha', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Configurar' }).click();
    const secret = await page.getByLabel('Segredo').inputValue();
    await page.getByLabel('Código de 6 dígitos').fill(totp(secret));
    await page.getByRole('button', { name: 'Ativar', exact: true }).click();
    await expect(page.getByText(/códigos de recuperação/)).toBeVisible();
    await page.goto('/#dashboard');
    await page.goto('/#settings');
    await expect(page.getByRole('button', { name: 'Desativar' })).toBeVisible();
    await page.goto('/#dashboard');
    await page.goto('/#settings');
    await expect(page.getByRole('button', { name: 'Desativar' })).toBeVisible();

    await page.getByRole('button', { name: /Sair/ }).click();
    await expect(page.getByRole('heading', { name: 'Entrar', exact: true })).toBeVisible();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Senha').fill(password);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByLabel(/Código de verificação/)).toBeVisible();
    await page.getByLabel(/Código de verificação/).fill(totp(secret, 1));
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible({ timeout: 20000 });
  });
});
