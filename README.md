# Remédios do dog

Mini app (navegador/celular) para marcar quem deu o remédio do cachorro e a que horas.
Separado da Dognerd; só usa o mesmo Supabase (projeto `sfsudyytbushirwlfsce`, schema `remedio`).

- `public/` — a página (HTML/CSS/JS puro, sem build), service worker dos avisos e ícones. Publicada na Vercel.
- `supabase/functions/remedio-api` — a única porta da tela para o banco; confere o PIN da casa.
- `supabase/functions/remedio-alerta` — o pg_cron chama de 5 em 5 min; avisa todos os celulares quando a dose com alerta passa 15 min sem ninguém marcar, e repete até alguém marcar (para na hora da dose seguinte).
- O banco (tabelas, cron) nasceu na migração `20260926700000_o_app_do_remedio_do_cachorro.sql` do repositório `ramonrgt/DN`, porque o histórico de migrações é do projeto.

Deploy das funções (da raiz deste repositório):

    npx supabase functions deploy remedio-api --no-verify-jwt --use-api --project-ref sfsudyytbushirwlfsce
    npx supabase functions deploy remedio-alerta --no-verify-jwt --use-api --project-ref sfsudyytbushirwlfsce
