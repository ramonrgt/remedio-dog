// Edge Function `remedio-api`: a única porta da tela para o banco. Toda chamada é
// POST { acao, pin, ... }; fora `estado` e `configurar`, o PIN da casa é conferido.
// Deploy: npx supabase functions deploy remedio-api --no-verify-jwt --project-ref sfsudyytbushirwlfsce

import { avisaTodos, CORS, hora, responde, sql, VAPID_PUBLICA } from '../_shared/comum.ts';

const FUSO = 'America/Sao_Paulo';
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dataOk = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

async function pinConfere(pin: unknown): Promise<boolean> {
  if (typeof pin !== 'string' || !pin) return false;
  const [c] = await sql`select pin_hash is not null and pin_hash = extensions.crypt(${pin}, pin_hash) as ok from remedio.casa`;
  if (!c?.ok) await espera(800);
  return !!c?.ok;
}

async function pessoaExiste(id: unknown): Promise<boolean> {
  if (typeof id !== 'number') return false;
  const [p] = await sql`select 1 from remedio.pessoas where id = ${id}`;
  return !!p;
}

async function entra(nome: unknown) {
  const n = typeof nome === 'string' ? nome.trim().slice(0, 40) : '';
  if (!n) return null;
  const [ja] = await sql`select id, nome from remedio.pessoas where lower(nome) = lower(${n})`;
  if (ja) return ja;
  const [nova] = await sql`insert into remedio.pessoas (nome) values (${n}) returning id, nome`;
  return nova;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return responde(405, { erro: 'Só POST.' });
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return responde(400, { erro: 'Pedido inválido.' }); }

  try {
    if (b.acao === 'estado') {
      const [c] = await sql`select nome_cachorro, pin_hash is not null as configurado from remedio.casa`;
      const pessoas = await sql`select id, nome from remedio.pessoas order by nome`;
      return responde(200, { configurado: c.configurado, nome_cachorro: c.nome_cachorro, pessoas });
    }

    if (b.acao === 'configurar') {
      const pin = String(b.pin ?? '');
      const cachorro = String(b.nome_cachorro ?? '').trim().slice(0, 30);
      if (!/^\d{4,8}$/.test(pin)) return responde(400, { erro: 'O PIN tem de ter de 4 a 8 números.' });
      if (!cachorro) return responde(400, { erro: 'Escreva o nome do cachorro.' });
      const feito = await sql`update remedio.casa set pin_hash = extensions.crypt(${pin}, extensions.gen_salt('bf')), nome_cachorro = ${cachorro} where pin_hash is null returning 1`;
      if (!feito.length) return responde(409, { erro: 'A casa já tem PIN. Entre com ele.' });
      return responde(200, { pessoa: await entra(b.nome) });
    }

    if (!(await pinConfere(b.pin))) return responde(401, { erro: 'PIN errado.' });

    if (b.acao === 'entrar') {
      const pessoa = await entra(b.nome);
      if (!pessoa) return responde(400, { erro: 'Escreva o seu nome.' });
      return responde(200, { pessoa });
    }

    if (b.acao === 'dados') {
      if (!dataOk(b.de) || !dataOk(b.ate)) return responde(400, { erro: 'Período inválido.' });
      const [c] = await sql`select nome_cachorro, (now() at time zone ${FUSO})::date::text as hoje, to_char(now() at time zone ${FUSO}, 'HH24:MI') as agora from remedio.casa`;
      const remedios = await sql`
        select id, nome, icone, cor, inicio::text, fim::text, continuo, alerta, ordem,
               array(select to_char(h, 'HH24:MI') from unnest(horarios) h order by h) as horarios
          from remedio.remedios order by ordem, id`;
      const doses = await sql`
        select d.id, d.remedio_id, d.dia::text, to_char(d.horario, 'HH24:MI') as horario,
               to_char(d.dado_em at time zone ${FUSO}, 'HH24:MI') as hora, d.pessoa_id, p.nome as pessoa,
               d.dado_em > now() - interval '15 minutes' as desfazivel
          from remedio.doses d left join remedio.pessoas p on p.id = d.pessoa_id
         where d.dia between ${b.de as string}::date and ${b.ate as string}::date
         order by d.dia, d.horario`;
      const alertas = await sql`
        select remedio_id, dia::text, to_char(horario, 'HH24:MI') as horario, enviados
          from remedio.alertas where dia between ${b.de as string}::date and ${b.ate as string}::date`;
      const pessoas = await sql`
        select p.id, p.nome, count(i.id)::int as aparelhos
          from remedio.pessoas p left join remedio.inscricoes i on i.pessoa_id = p.id
         group by p.id order by p.nome`;
      return responde(200, { ...c, remedios, doses, alertas, pessoas, vapid: VAPID_PUBLICA });
    }

    if (b.acao === 'dar') {
      if (!(await pessoaExiste(b.pessoa_id))) return responde(400, { erro: 'Escolha quem você é de novo.' });
      const horario = String(b.horario ?? '');
      const [r] = await sql`
        select r.id, r.nome, (now() at time zone ${FUSO})::date as hoje
          from remedio.remedios r
         where r.id = ${Number(b.remedio_id)}
           and ${horario}::time = any(r.horarios)
           and (now() at time zone ${FUSO})::date >= r.inicio
           and (r.continuo or r.fim is null or (now() at time zone ${FUSO})::date <= r.fim)`;
      if (!r) return responde(400, { erro: 'Essa dose não é de hoje.' });
      const [nova] = await sql`
        insert into remedio.doses (remedio_id, dia, horario, pessoa_id)
        values (${r.id}, ${r.hoje}, ${horario}::time, ${b.pessoa_id as number})
        on conflict (remedio_id, dia, horario) do nothing
        returning id, to_char(dado_em at time zone ${FUSO}, 'HH24:MI') as hora`;
      if (!nova) {
        const [ja] = await sql`
          select p.nome as pessoa, to_char(d.dado_em at time zone ${FUSO}, 'HH24:MI') as hora
            from remedio.doses d left join remedio.pessoas p on p.id = d.pessoa_id
           where d.remedio_id = ${r.id} and d.dia = ${r.hoje} and d.horario = ${horario}::time`;
        return responde(409, { erro: `${ja?.pessoa ?? 'Alguém'} já deu às ${ja?.hora ?? '?'}.` });
      }
      // Se a dose já tinha disparado aviso, avisa que alguém deu — e o aviso some.
      const [al] = await sql`select enviados from remedio.alertas where remedio_id = ${r.id} and dia = ${r.hoje} and horario = ${horario}::time`;
      if (al?.enviados > 0) {
        const [p] = await sql`select nome from remedio.pessoas where id = ${b.pessoa_id as number}`;
        await avisaTodos({
          titulo: `${p.nome} deu o ${r.nome.toLowerCase()} das ${hora(horario)}`,
          texto: `Às ${nova.hora}. Os avisos pararam.`,
          tag: `dose-${horario}`,
        }, { exceto: b.pessoa_id as number }).catch(() => {});
      }
      return responde(200, { dose: nova });
    }

    if (b.acao === 'desfazer') {
      const apagada = await sql`delete from remedio.doses where id = ${Number(b.dose_id)} and dado_em > now() - interval '15 minutes' returning id`;
      if (!apagada.length) return responde(409, { erro: 'Só dá para desfazer nos primeiros 15 minutos.' });
      return responde(200, { ok: true });
    }

    if (b.acao === 'fim') {
      const continuo = b.continuo === true;
      const fim = continuo ? null : b.fim;
      if (!continuo && !dataOk(fim)) return responde(400, { erro: 'Escolha o dia da última dose.' });
      const feito = await sql`
        update remedio.remedios set continuo = ${continuo}, fim = ${fim as string | null}::date
         where id = ${Number(b.remedio_id)}
           and (${continuo} or ${fim as string | null}::date >= (now() at time zone ${FUSO})::date)
        returning id`;
      if (!feito.length) return responde(400, { erro: 'A data não pode ser antes de hoje.' });
      return responde(200, { ok: true });
    }

    if (b.acao === 'inscrever') {
      const s = b.sub as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      if (!s?.endpoint || !s.keys?.p256dh || !s.keys?.auth) return responde(400, { erro: 'Inscrição inválida.' });
      if (!(await pessoaExiste(b.pessoa_id))) return responde(400, { erro: 'Escolha quem você é de novo.' });
      await sql`
        insert into remedio.inscricoes (pessoa_id, endpoint, p256dh, auth)
        values (${b.pessoa_id as number}, ${s.endpoint}, ${s.keys.p256dh}, ${s.keys.auth})
        on conflict (endpoint) do update set pessoa_id = excluded.pessoa_id, p256dh = excluded.p256dh, auth = excluded.auth`;
      return responde(200, { ok: true });
    }

    if (b.acao === 'testar_aviso') {
      if (!(await pessoaExiste(b.pessoa_id))) return responde(400, { erro: 'Escolha quem você é de novo.' });
      const [i] = await sql`select count(*)::int as n from remedio.inscricoes where pessoa_id = ${b.pessoa_id as number}`;
      if (!i.n) return responde(400, { erro: 'Este celular ainda não liberou os avisos.' });
      const r = await avisaTodos({ titulo: 'Teste de aviso', texto: 'Se você está lendo isto, os avisos chegam neste celular.', tag: 'teste' }, { so: b.pessoa_id as number });
      return responde(200, r);
    }

    if (b.acao === 'trocar_pin') {
      const novo = String(b.novo_pin ?? '');
      if (!/^\d{4,8}$/.test(novo)) return responde(400, { erro: 'O PIN novo tem de ter de 4 a 8 números.' });
      await sql`update remedio.casa set pin_hash = extensions.crypt(${novo}, extensions.gen_salt('bf'))`;
      return responde(200, { ok: true });
    }

    if (b.acao === 'cachorro') {
      const n = String(b.nome ?? '').trim().slice(0, 30);
      if (!n) return responde(400, { erro: 'Escreva o nome do cachorro.' });
      await sql`update remedio.casa set nome_cachorro = ${n}`;
      return responde(200, { ok: true });
    }

    return responde(400, { erro: 'Ação desconhecida.' });
  } catch (e) {
    console.error(e);
    return responde(500, { erro: 'Falhou no servidor. Tente de novo.' });
  }
});
