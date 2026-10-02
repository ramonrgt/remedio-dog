// Edge Function `remedio-alerta`: o pg_cron chama de 5 em 5 minutos. Para as doses
// com alerta ligado:
//   • 10 min antes da hora → um lembrete (uma vez só), se ainda não foi dada;
//   • 5 min depois da hora → primeiro aviso, e daí de 5 em 5 min até alguém marcar.
// A repetição para sozinha na hora da dose seguinte do mesmo remédio (ou à meia-noite,
// na última). Doses do mesmo horário vão juntas num aviso só.
// O lembrete fica em `alertas` com enviados = 0 (o histórico só conta os avisos de atraso).
// Só aceita a chave CRON_SECRET (a mesma do Vault que o banco usa).
// Deploy: npx supabase functions deploy remedio-alerta --no-verify-jwt --use-api --project-ref sfsudyytbushirwlfsce

import { avisaDosesDadas, avisaTodos, CORS, hora, responde, sql } from '../_shared/comum.ts';

const FUSO = 'America/Sao_Paulo';
const CRON = Deno.env.get('CRON_SECRET') ?? '';

const juntaNomes = (l: string[]) => (l.length > 1 ? l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1] : l[0]);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const chave = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  if (!CRON || chave !== CRON) return responde(401, { erro: 'Só a rodada do banco chama isto.' });

  try {
    // Primeiro o "fulano deu" que já pode sair (substitui no celular o alerta do mesmo horário).
    const deu = await avisaDosesDadas();

    // Sem celular inscrito, não há a quem avisar — e o histórico não conta aviso que não saiu.
    const [ins] = await sql`select count(*)::int as n from remedio.inscricoes`;
    if (!ins.n) return responde(200, { deu, doses: 0, sem_celulares: true });

    // tipo 'lembrete': entre 10 e 5 min antes, sem registro ainda.
    // tipo 'atraso': 5 min depois ou mais, antes da dose seguinte, com o último aviso há 4+ min.
    const pendentes = await sql`
      with agora as (select now() at time zone ${FUSO} as t)
      select r.id, r.nome, to_char(h, 'HH24:MI:SS') as horario, agora.t::date as dia, an.nome as animal,
             case when agora.t::time < h then 'lembrete' else 'atraso' end as tipo
        from remedio.remedios r
        cross join agora
        join remedio.animais an on an.id = r.animal_id
        cross join lateral unnest(r.horarios) h
        left join remedio.alertas a on a.remedio_id = r.id and a.dia = agora.t::date and a.horario = h
       where r.alerta
         and agora.t::date >= r.inicio
         and (r.continuo or r.fim is null or agora.t::date <= r.fim)
         and not exists (select 1 from remedio.doses d where d.remedio_id = r.id and d.dia = agora.t::date and d.horario = h)
         and (
           (agora.t::time >= h - interval '10 minutes' and agora.t::time < h - interval '4 minutes' and a.remedio_id is null)
           or
           (agora.t::time >= h + interval '5 minutes'
             and agora.t::time < coalesce((select min(h2) from unnest(r.horarios) h2 where h2 > h), time '23:59:59')
             and (a.remedio_id is null or a.enviados = 0 or a.ultimo_em <= now() - interval '4 minutes'))
         )
       order by h, an.ordem, r.ordem`;

    // Agrupa por horário + tipo: um aviso só para "antibiótico, D3 e ômega 3 das 7h".
    const grupos = new Map<string, typeof pendentes>();
    for (const p of pendentes) {
      const k = p.horario + '|' + p.tipo;
      if (!grupos.has(k)) grupos.set(k, [] as unknown as typeof pendentes);
      grupos.get(k)!.push(p);
    }

    const saida = [];
    for (const [, g] of grupos) {
      const { horario, tipo } = g[0];
      // "Bruno: antibiótico e D3 · Mel: vermífugo" — sem artigo, que não sabemos o gênero do animal.
      const porAnimal = new Map<string, string[]>();
      for (const p of g) porAnimal.set(p.animal, [...(porAnimal.get(p.animal) ?? []), p.nome.toLowerCase()]);
      const lista = [...porAnimal].map(([a, rs]) => `${a}: ${juntaNomes(rs)}`).join(' · ');
      let n = 0;
      for (const p of g) {
        const [a] = tipo === 'lembrete'
          ? await sql`insert into remedio.alertas (remedio_id, dia, horario, enviados, ultimo_em) values (${p.id}, ${p.dia}, ${p.horario}::time, 0, now())
                      on conflict (remedio_id, dia, horario) do nothing returning enviados`
          : await sql`insert into remedio.alertas (remedio_id, dia, horario, enviados, ultimo_em) values (${p.id}, ${p.dia}, ${p.horario}::time, 1, now())
                      on conflict (remedio_id, dia, horario) do update set enviados = remedio.alertas.enviados + 1, ultimo_em = now()
                      returning enviados`;
        n = Math.max(n, a?.enviados ?? 0);
      }
      const aviso = tipo === 'lembrete'
        ? { titulo: `Daqui a pouco, às ${hora(horario)}`, texto: `${lista}. Quem der, marque no app.` }
        : { titulo: `Remédio das ${hora(horario)} ainda não foi dado`,
            texto: `${lista}. ${n > 1 ? `${n}º aviso. ` : ''}Toque para marcar quem deu.` };
      const r = await avisaTodos({ ...aviso, tag: `dose-${horario.slice(0, 5)}`, renotificar: tipo === 'atraso' });
      saida.push({ horario, tipo, remedios: g.map((p) => p.nome), aviso: n, ...r });
    }
    return responde(200, { deu, grupos: saida.length, saida });
  } catch (e) {
    console.error(e);
    return responde(500, { erro: (e as Error).message });
  }
});
