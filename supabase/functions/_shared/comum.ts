// Peças comuns às duas funções: conexão direta no schema `remedio`, resposta com
// CORS e o envio de alerta ao celular (Web Push, com as chaves VAPID do projeto).

import postgres from 'npm:postgres@3.4.5';
import webpush from 'npm:web-push@3.6.7';

// bigint volta como número (os ids são pequenos), para comparar com o que a tela manda.
export const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  prepare: false,
  max: 3,
  types: { bigint: { to: 20, from: [20], parse: (x: string) => Number(x), serialize: (x: number) => String(x) } },
});

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export const responde = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

export const VAPID_PUBLICA = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
const VAPID_PRIVADA = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
const ASSUNTO = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:contato@dognerd.app';

export type Aviso = { titulo: string; texto: string; tag: string; renotificar?: boolean };

// Manda para os aparelhos inscritos: todos, menos `exceto` (quem causou o aviso),
// ou só os de `so` (o teste de um celular).
// Inscrição morta (404/410) é apagada.
export async function avisaTodos(aviso: Aviso, filtro: { exceto?: number; so?: number } = {}): Promise<{ enviados: number; erros: string[] }> {
  if (!VAPID_PUBLICA || !VAPID_PRIVADA) return { enviados: 0, erros: ['VAPID não configurada.'] };
  webpush.setVapidDetails(ASSUNTO, VAPID_PUBLICA, VAPID_PRIVADA);
  const inscricoes = await sql`select id, pessoa_id, endpoint, p256dh, auth from remedio.inscricoes`;
  const corpo = JSON.stringify({ ...aviso, href: '/' });
  let enviados = 0;
  const erros: string[] = [];
  const mortas: number[] = [];
  for (const i of inscricoes) {
    if (filtro.exceto && i.pessoa_id === filtro.exceto) continue;
    if (filtro.so && i.pessoa_id !== filtro.so) continue;
    try {
      await webpush.sendNotification({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, corpo, { TTL: 3600, urgency: 'high' });
      enviados++;
    } catch (e) {
      const st = (e as { statusCode?: number }).statusCode;
      if (st === 404 || st === 410) mortas.push(i.id);
      else erros.push(`${i.id}: ${(e as Error).message ?? st}`);
    }
  }
  if (mortas.length) await sql`delete from remedio.inscricoes where id in ${sql(mortas)}`;
  return { enviados, erros };
}

export const hhmm = (t: string) => t.slice(0, 5);
export const hora = (t: string) => (t.slice(3, 5) === '00' ? `${Number(t.slice(0, 2))}h` : `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`);
