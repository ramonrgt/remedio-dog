// Edge Function `remedio-alerta`: o pg_cron chama de 5 em 5 minutos. Para cada dose
// com alerta ligado que passou 15 minutos da hora sem ninguém marcar, avisa todos
// os celulares — e repete a cada rodada até alguém marcar. A repetição para
// sozinha na hora da dose seguinte do mesmo remédio (ou à meia-noite, na última).
// Só aceita a chave CRON_SECRET (a mesma do Vault que o banco usa).
// Deploy: npx supabase functions deploy remedio-alerta --no-verify-jwt --project-ref sfsudyytbushirwlfsce

import { avisaTodos, CORS, hora, responde, sql } from '../_shared/comum.ts';

const FUSO = 'America/Sao_Paulo';
const CRON = Deno.env.get('CRON_SECRET') ?? '';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const chave = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  if (!CRON || chave !== CRON) return responde(401, { erro: 'Só a rodada do banco chama isto.' });

  try {
    // Sem celular inscrito, não há a quem avisar — e o histórico não conta aviso que não saiu.
    const [ins] = await sql`select count(*)::int as n from remedio.inscricoes`;
    if (!ins.n) return responde(200, { doses: 0, sem_celulares: true });

    const pendentes = await sql`
      with agora as (select now() at time zone ${FUSO} as t)
      select r.id, r.nome, to_char(h, 'HH24:MI:SS') as horario, agora.t::date as dia, c.nome_cachorro
        from remedio.remedios r
        cross join agora
        cross join remedio.casa c
        cross join lateral unnest(r.horarios) h
       where r.alerta
         and agora.t::date >= r.inicio
         and (r.continuo or r.fim is null or agora.t::date <= r.fim)
         and agora.t::time >= h + interval '15 minutes'
         and agora.t::time < coalesce((select min(h2) from unnest(r.horarios) h2 where h2 > h), time '23:59:59')
         and not exists (select 1 from remedio.doses d where d.remedio_id = r.id and d.dia = agora.t::date and d.horario = h)
         and not exists (select 1 from remedio.alertas a where a.remedio_id = r.id and a.dia = agora.t::date and a.horario = h
                           and a.ultimo_em > now() - interval '4 minutes')`;

    const saida = [];
    for (const p of pendentes) {
      const [a] = await sql`
        insert into remedio.alertas (remedio_id, dia, horario, enviados, ultimo_em)
        values (${p.id}, ${p.dia}, ${p.horario}::time, 1, now())
        on conflict (remedio_id, dia, horario) do update set enviados = remedio.alertas.enviados + 1, ultimo_em = now()
        returning enviados`;
      const quem = p.nome_cachorro ? ` do ${p.nome_cachorro}` : '';
      const r = await avisaTodos({
        titulo: `O ${p.nome.toLowerCase()}${quem} das ${hora(p.horario)} ainda não foi dado`,
        texto: a.enviados > 1 ? `${a.enviados}º aviso. Toque para marcar quem deu.` : 'Toque para marcar quem deu.',
        tag: `dose-${p.id}-${p.horario.slice(0, 5)}`,
        renotificar: true,
      });
      saida.push({ remedio: p.nome, horario: p.horario, aviso: a.enviados, ...r });
    }
    return responde(200, { doses: saida.length, saida });
  } catch (e) {
    console.error(e);
    return responde(500, { erro: (e as Error).message });
  }
});
