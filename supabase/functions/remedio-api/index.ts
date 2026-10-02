// Edge Function `remedio-api`: a única porta da tela para o banco. Toda chamada é
// POST { acao, pin, ... }; fora `estado` e `configurar`, o PIN da casa é conferido.
// Deploy: npx supabase functions deploy remedio-api --no-verify-jwt --project-ref sfsudyytbushirwlfsce

import { avisaTodos, CORS, hora, responde, sql, VAPID_PUBLICA } from '../_shared/comum.ts';

const FUSO = 'America/Sao_Paulo';
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dataOk = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const AVATARES = ['caramelo', 'labrador-preto', 'beagle', 'shih-tzu', 'golden', 'salsicha', 'dalmata', 'pug', 'tricolor', 'preto-e-branco', 'labrador-marrom', 'pitbull'];
const CORES = ['roxo', 'rosa', 'amarelo', 'verde'];
const ICONES = ['ti-pill', 'ti-capsule-horizontal', 'ti-sun', 'ti-droplet', 'ti-vaccine', 'ti-bone', 'ti-heart', 'ti-bottle'];
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Endereço de internet de quem chamou (para saber se veio da rede da empresa).
const ipDe = (req: Request) => (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? '').trim() || null;

// Distância em metros entre dois pontos (haversine).
function metros(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000, rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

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

  const ip = ipDe(req);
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
      await sql`insert into remedio.animais (nome, avatar, ordem) select ${cachorro}, 'caramelo', 1 where not exists (select 1 from remedio.animais)`;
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
      const [c] = await sql`
        select nome_cachorro, janela_antes_min, ip_empresa is not null as tem_rede, coalesce(ip_empresa = ${ip}, false) as na_rede,
               (now() at time zone ${FUSO})::date::text as hoje, to_char(now() at time zone ${FUSO}, 'HH24:MI') as agora
          from remedio.casa`;
      const [animais, remedios, doses, alertas, pessoas, tentativas] = await Promise.all([
        sql`select a.id, a.nome, a.avatar, a.lat, a.lng, a.raio_m, a.ordem, p.nome as local_por,
                   to_char(a.local_em at time zone ${FUSO}, 'DD/MM "às" HH24:MI') as local_em
              from remedio.animais a left join remedio.pessoas p on p.id = a.local_por order by a.ordem, a.id`,
        sql`
        select id, animal_id, nome, icone, cor, inicio::text, fim::text, continuo, alerta, ordem,
               array(select to_char(h, 'HH24:MI') from unnest(horarios) h order by h) as horarios
          from remedio.remedios order by ordem, id`,
        sql`
        select d.id, d.remedio_id, d.dia::text, to_char(d.horario, 'HH24:MI') as horario,
               to_char(d.dado_em at time zone ${FUSO}, 'HH24:MI') as hora, d.pessoa_id, p.nome as pessoa,
               d.dado_em > now() - interval '15 minutes' as desfazivel,
               round(d.distancia_m)::int as distancia_m, d.rede_empresa,
               rp.nome as registrado_por, to_char(d.registrado_em at time zone ${FUSO}, 'DD/MM HH24:MI') as registrado_em
          from remedio.doses d left join remedio.pessoas p on p.id = d.pessoa_id
          left join remedio.pessoas rp on rp.id = d.registrado_por
         where d.dia between ${b.de as string}::date and ${b.ate as string}::date
         order by d.dia, d.horario`,
        sql`
        select remedio_id, dia::text, to_char(horario, 'HH24:MI') as horario, enviados
          from remedio.alertas where dia between ${b.de as string}::date and ${b.ate as string}::date`,
        sql`
        select p.id, p.nome, p.admin, count(i.id)::int as aparelhos
          from remedio.pessoas p left join remedio.inscricoes i on i.pessoa_id = p.id
         group by p.id order by p.nome`,
        sql`
        select t.remedio_id, t.dia::text, to_char(t.horario, 'HH24:MI') as horario, p.nome as pessoa,
               to_char(t.em at time zone ${FUSO}, 'HH24:MI') as hora, t.motivo, round(t.distancia_m)::int as distancia_m
          from remedio.tentativas t left join remedio.pessoas p on p.id = t.pessoa_id
         where t.dia between ${b.de as string}::date and ${b.ate as string}::date
         order by t.em`,
      ]);
      return responde(200, { ...c, animais, remedios, doses, alertas, pessoas, tentativas, vapid: VAPID_PUBLICA });
    }

    if (b.acao === 'dar') {
      if (!(await pessoaExiste(b.pessoa_id))) return responde(400, { erro: 'Escolha quem você é de novo.' });
      const horario = String(b.horario ?? '');
      const [r] = await sql`
        select r.id, r.nome, (now() at time zone ${FUSO})::date as hoje, a.nome as animal, a.lat, a.lng, a.raio_m, c.ip_empresa,
               (now() at time zone ${FUSO})::time >= ${horario}::time - make_interval(mins => c.janela_antes_min) as na_janela,
               to_char(${horario}::time - make_interval(mins => c.janela_antes_min), 'HH24:MI') as libera_as
          from remedio.remedios r
          join remedio.animais a on a.id = r.animal_id
          cross join remedio.casa c
         where r.id = ${Number(b.remedio_id)}
           and ${horario}::time = any(r.horarios)
           and (now() at time zone ${FUSO})::date >= r.inicio
           and (r.continuo or r.fim is null or (now() at time zone ${FUSO})::date <= r.fim)`;
      if (!r) return responde(400, { erro: 'Essa dose não é de hoje.' });
      const barra = async (motivo: string, dist: number | null, prec: number | null) => {
        await sql`insert into remedio.tentativas (remedio_id, dia, horario, pessoa_id, motivo, distancia_m, precisao_m, ip)
                  values (${r.id}, ${r.hoje}, ${horario}::time, ${b.pessoa_id as number}, ${motivo}, ${dist}, ${prec}, ${ip})`.catch(() => {});
      };
      if (!r.na_janela) await barra('cedo', null, null);
      if (!r.na_janela) return responde(403, { erro: `Essa dose só pode ser marcada a partir das ${r.libera_as}.` });

      // Trava de local: só registra perto do animal. O GPS dentro de prédio erra; metade do
      // erro informado pelo celular (até 7,5 m) entra de folga.
      if (r.lat === null || r.lng === null) await barra('sem_local', null, null);
      if (r.lat === null || r.lng === null) return responde(409, { erro: `O local do ${r.animal} ainda não foi marcado. Toque em "O ${r.animal} fica aqui" estando ao lado dele.` });
      const lat = num(b.lat), lng = num(b.lng), precisao = num(b.precisao);
      if (lat === null || lng === null || precisao === null) { await barra('sem_gps', null, null); return responde(400, { erro: 'Sem localização. Libere a localização para o app e tente de novo.' }); }
      if (precisao > 50) await barra('impreciso', lat !== null && r.lat !== null ? metros(lat, lng!, r.lat, r.lng) : null, precisao);
      if (precisao > 50) return responde(400, { erro: `O GPS está impreciso (±${Math.round(precisao)} m). Ligue o Wi-Fi, espere alguns segundos e tente de novo.` });
      const dist = metros(lat, lng, r.lat, r.lng);
      if (dist > r.raio_m + Math.min(precisao, 15) / 2) await barra('longe', dist, precisao);
      if (dist > r.raio_m + Math.min(precisao, 15) / 2) return responde(403, { erro: `Você está a ${Math.round(dist)} m do ${r.animal}. Chegue mais perto (até ${r.raio_m} m) para registrar.`, distancia_m: Math.round(dist) });
      const naRede = r.ip_empresa ? r.ip_empresa === ip : null;

      const [nova] = await sql`
        insert into remedio.doses (remedio_id, dia, horario, pessoa_id, distancia_m, precisao_m, ip, rede_empresa)
        values (${r.id}, ${r.hoje}, ${horario}::time, ${b.pessoa_id as number}, ${dist}, ${precisao}, ${ip}, ${naRede})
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
          titulo: `${p.nome} deu: ${r.animal} — ${r.nome.toLowerCase()} das ${hora(horario)}`,
          texto: `Às ${nova.hora}. Os avisos pararam.`,
          tag: `dose-${horario}`,
        }, { exceto: b.pessoa_id as number }).catch(() => {});
      }
      return responde(200, { dose: nova });
    }

    if (b.acao === 'dar_admin') {
      const [eu] = await sql`select admin from remedio.pessoas where id = ${Number(b.pessoa_id)}`;
      if (!eu?.admin) return responde(403, { erro: 'Só o admin registra dose sem GPS.' });
      const dia = String(b.dia ?? ''), horario = String(b.horario ?? ''), horaDada = String(b.hora ?? '');
      if (!dataOk(dia) || !/^\d\d:\d\d$/.test(horario) || !/^\d\d:\d\d$/.test(horaDada)) return responde(400, { erro: 'Dia ou hora inválidos.' });
      const [quem] = await sql`select id, nome from remedio.pessoas where id = ${Number(b.quem_id)}`;
      if (!quem) return responde(400, { erro: 'Escolha quem deu.' });
      const [r] = await sql`
        select r.id, r.nome, a.nome as animal,
               (${dia}::date + ${horaDada}::time) at time zone ${FUSO} as dado_em,
               (${dia}::date + ${horaDada}::time) at time zone ${FUSO} > now() as no_futuro,
               ${dia}::date < (now() at time zone ${FUSO})::date - 30 as velho
          from remedio.remedios r join remedio.animais a on a.id = r.animal_id
         where r.id = ${Number(b.remedio_id)}
           and ${horario}::time = any(r.horarios)
           and ${dia}::date >= r.inicio
           and (r.continuo or r.fim is null or ${dia}::date <= r.fim)`;
      if (!r) return responde(400, { erro: 'Essa dose não existe nesse dia.' });
      if (r.no_futuro) return responde(400, { erro: 'A hora informada ainda não chegou.' });
      if (r.velho) return responde(400, { erro: 'Só dá para registrar doses dos últimos 30 dias.' });
      const [nova] = await sql`
        insert into remedio.doses (remedio_id, dia, horario, pessoa_id, dado_em, registrado_por, registrado_em)
        values (${r.id}, ${dia}::date, ${horario}::time, ${quem.id}, ${r.dado_em}, ${Number(b.pessoa_id)}, now())
        on conflict (remedio_id, dia, horario) do nothing
        returning id, to_char(dado_em at time zone ${FUSO}, 'HH24:MI') as hora`;
      if (!nova) return responde(409, { erro: 'Essa dose já está registrada.' });
      const [al] = await sql`select enviados from remedio.alertas where remedio_id = ${r.id} and dia = ${dia}::date and horario = ${horario}::time`;
      if (al?.enviados > 0) {
        await avisaTodos({ titulo: `${quem.nome} deu: ${r.animal} — ${r.nome.toLowerCase()} das ${hora(horario)}`, texto: `Registrado pelo admin. Os avisos pararam.`, tag: `dose-${horario}` }).catch(() => {});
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

    if (b.acao === 'animal_salvar') {
      const nome = String(b.nome ?? '').trim().slice(0, 30);
      const avatar = AVATARES.includes(String(b.avatar)) ? String(b.avatar) : 'caramelo';
      if (!nome) return responde(400, { erro: 'Escreva o nome do animal.' });
      if (b.id) {
        const feito = await sql`update remedio.animais set nome = ${nome}, avatar = ${avatar} where id = ${Number(b.id)} returning id`;
        if (!feito.length) return responde(404, { erro: 'Animal não encontrado.' });
        return responde(200, { id: feito[0].id });
      }
      const [novo] = await sql`insert into remedio.animais (nome, avatar, ordem) select ${nome}, ${avatar}, coalesce(max(ordem), 0) + 1 from remedio.animais returning id`;
      return responde(200, { id: novo.id });
    }

    if (b.acao === 'animal_local') {
      const lat = num(b.lat), lng = num(b.lng), precisao = num(b.precisao);
      if (lat === null || lng === null || precisao === null) return responde(400, { erro: 'Sem localização.' });
      if (precisao > 30) return responde(400, { erro: `O GPS está impreciso (±${Math.round(precisao)} m). Ligue o Wi-Fi, espere alguns segundos e tente de novo.` });
      const quem = (await pessoaExiste(b.pessoa_id)) ? (b.pessoa_id as number) : null;
      const feito = await sql`update remedio.animais set lat = ${lat}, lng = ${lng}, local_por = ${quem}, local_em = now() where id = ${Number(b.animal_id)} returning nome`;
      if (!feito.length) return responde(404, { erro: 'Animal não encontrado.' });
      return responde(200, { ok: true });
    }

    if (b.acao === 'rede_empresa') {
      if (!ip) return responde(400, { erro: 'Não deu para ler a rede deste celular.' });
      await sql`update remedio.casa set ip_empresa = ${ip}`;
      return responde(200, { ok: true });
    }

    if (b.acao === 'remedio_salvar') {
      const nome = String(b.nome ?? '').trim().slice(0, 30);
      const horarios = Array.isArray(b.horarios) ? [...new Set((b.horarios as unknown[]).map(String).filter((h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h)))].sort() : [];
      if (!nome) return responde(400, { erro: 'Escreva o nome do remédio.' });
      if (!horarios.length || horarios.length > 6) return responde(400, { erro: 'Escolha de 1 a 6 horários.' });
      const cor = CORES.includes(String(b.cor)) ? String(b.cor) : 'roxo';
      const icone = ICONES.includes(String(b.icone)) ? String(b.icone) : 'ti-pill';
      const continuo = b.continuo === true;
      const fim = continuo ? null : dataOk(b.fim) ? (b.fim as string) : null;
      const [a] = await sql`select id from remedio.animais where id = ${Number(b.animal_id)}`;
      if (!a) return responde(404, { erro: 'Animal não encontrado.' });
      const [novo] = await sql`
        insert into remedio.remedios (animal_id, nome, icone, cor, horarios, continuo, fim, alerta, ordem)
        select ${a.id}, ${nome}, ${icone}, ${cor}, ${horarios}::time[], ${continuo}, ${fim}::date, true, coalesce(max(ordem), 0) + 1 from remedio.remedios
        returning id`;
      return responde(200, { id: novo.id });
    }

    if (b.acao === 'remedio_apagar') {
      const feito = await sql`delete from remedio.remedios r where r.id = ${Number(b.remedio_id)} and not exists (select 1 from remedio.doses d where d.remedio_id = r.id) returning id`;
      if (!feito.length) return responde(409, { erro: 'Esse remédio já tem doses no histórico. Para parar, use "Até quando" e escolha hoje.' });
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
