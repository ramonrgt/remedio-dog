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

const juntaNomes = (l: string[]) => (l.length > 1 ? l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1] : l[0] ?? '');

// AVISO "FULANO DEU" (2026-10-02): doses ainda não avisadas, agrupadas por (horário, quem
// deu). O grupo sai numa mensagem só quando a pessoa deu tudo daquele horário, ou 3 minutos
// depois da última dose dela — o que vier primeiro. Dose de outro dia, ou registrada há
// mais de 30 minutos (ex.: antes desta função existir), é marcada como avisada sem aviso.
// Chamada pela remedio-api logo depois de cada registro e pelo relógio de minuto em minuto.
export async function avisaDosesDadas(): Promise<number> {
  const FUSO = 'America/Sao_Paulo';
  await sql`
    update remedio.doses set avisado_em = now()
     where avisado_em is null
       and (dia <> (now() at time zone ${FUSO})::date or coalesce(registrado_em, dado_em) < now() - interval '30 minutes')`;
  const pend = await sql`
    select d.id, to_char(d.horario, 'HH24:MI') as horario, d.pessoa_id, p.nome as pessoa,
           coalesce(d.registrado_por, d.pessoa_id) as autor, rp.nome as registrado_por,
           to_char(d.dado_em at time zone ${FUSO}, 'HH24:MI') as hora, r.nome, a.nome as animal,
           coalesce(d.registrado_em, d.dado_em) as momento
      from remedio.doses d
      join remedio.remedios r on r.id = d.remedio_id
      join remedio.animais a on a.id = r.animal_id
      left join remedio.pessoas p on p.id = d.pessoa_id
      left join remedio.pessoas rp on rp.id = d.registrado_por
     where d.avisado_em is null
     order by d.horario, a.ordem, r.ordem`;
  if (!pend.length) return 0;
  const slots = await sql`
    with hoje as (select (now() at time zone ${FUSO})::date as d)
    select to_char(h, 'HH24:MI') as horario, count(*)::int as previstas, count(dd.id)::int as dadas
      from remedio.remedios r
      cross join hoje
      cross join lateral unnest(r.horarios) h
      left join remedio.doses dd on dd.remedio_id = r.id and dd.dia = hoje.d and dd.horario = h
     where hoje.d >= r.inicio and (r.continuo or r.fim is null or hoje.d <= r.fim)
     group by h`;
  const completo = new Map(slots.map((s) => [s.horario, s.dadas >= s.previstas]));
  const grupos = new Map<string, typeof pend>();
  for (const d of pend) {
    const k = d.horario + '|' + d.pessoa_id;
    if (!grupos.has(k)) grupos.set(k, [] as unknown as typeof pend);
    grupos.get(k)!.push(d);
  }
  let enviados = 0;
  for (const [, g] of grupos) {
    const ultimo = Math.max(...g.map((d) => new Date(d.momento).getTime()));
    if (!completo.get(g[0].horario) && Date.now() - ultimo < 3 * 60 * 1000) continue; // espera a pessoa terminar
    const meus = await sql`update remedio.doses set avisado_em = now() where id in ${sql(g.map((d) => d.id))} and avisado_em is null returning id`;
    const ids = new Set(meus.map((m) => m.id));
    const lista = g.filter((d) => ids.has(d.id));
    if (!lista.length) continue;
    const porAnimal = new Map<string, string[]>();
    for (const d of lista) porAnimal.set(d.animal, [...(porAnimal.get(d.animal) ?? []), d.nome.toLowerCase()]);
    const texto = [...porAnimal].map(([a, rs]) => `${a}: ${juntaNomes(rs)}`).join(' · ');
    const { horario, pessoa, registrado_por, autor } = lista[0];
    const horaDada = lista.map((d) => d.hora).sort().pop();
    const extra = registrado_por ? ` Registro do ${registrado_por}.` : '';
    await avisaTodos({
      titulo: `${pessoa ?? 'Alguém'} deu ${lista.length > 1 ? 'os remédios' : 'o remédio'} das ${hora(horario + ':00')}`,
      texto: `${texto}. Às ${horaDada}.${extra}`,
      tag: `dose-${horario}`,
    }, { exceto: autor }).catch(() => {});
    enviados++;
  }
  return enviados;
}
