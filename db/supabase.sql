-- Tables live in their own schema, which the public API does not expose.
create schema pitwall;

create table pitwall.config (secret_sha256 text not null);
create table pitwall.players (id bigint generated always as identity primary key, token text unique not null, team text not null, color text not null);
create unique index players_team on pitwall.players (lower(team));
create table pitwall.joins (ip text not null, at timestamptz not null default now());
create index joins_ip on pitwall.joins (ip, at);
create table pitwall.leagues (id bigint generated always as identity primary key, code text unique not null, name text not null);
create table pitwall.members (league bigint references pitwall.leagues, player bigint references pitwall.players, primary key (league, player));
create table pitwall.runs (id bigint generated always as identity primary key, player bigint not null references pitwall.players,
  round int not null, event text not null, score double precision not null, input jsonb not null, result jsonb not null);
create index runs_board on pitwall.runs (round, event, player);

alter table pitwall.config enable row level security;
alter table pitwall.players enable row level security;
alter table pitwall.joins enable row level security;
alter table pitwall.leagues enable row level security;
alter table pitwall.members enable row level security;
alter table pitwall.runs enable row level security;

-- Existing installs can rerun just this function definition to enable compact standings.
create or replace function public.pitwall(secret text, op text, args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pid bigint := (args->>'player')::bigint;
  scores boolean := coalesce((args->>'scores')::boolean, false);
  lid bigint;
  used int;
  out jsonb;
begin
  if not exists (select 1 from pitwall.config c where c.secret_sha256 = encode(sha256(convert_to(secret, 'utf8')), 'hex')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if op = 'findPlayer' then
    select jsonb_build_object('id', p.id, 'team', p.team, 'color', p.color) into out from pitwall.players p where p.token = args->>'hash';

  elsif op = 'addPlayer' then
    if args->>'ip' is not null then
      perform pg_advisory_xact_lock(hashtext(args->>'ip'));
      if (select count(*) from pitwall.joins j where j.ip = args->>'ip' and j.at > now() - interval '1 hour') >= 20 then
        return '"limit"';
      end if;
      insert into pitwall.joins (ip) values (args->>'ip');
    end if;
    begin
      insert into pitwall.players (token, team, color) values (args->>'hash', args->>'team', args->>'color');
      out := '"ok"';
    exception when unique_violation then
      out := '"taken"';
    end;

  elsif op = 'runCounts' then
    select coalesce(jsonb_object_agg(t.event, t.n), '{}') into out from
      (select r.event, count(*) as n from pitwall.runs r where r.player = pid and r.round = (args->>'round')::int group by r.event) t;

  elsif op = 'addRun' then
    perform pg_advisory_xact_lock(pid);
    select count(*) into used from pitwall.runs r where r.player = pid and r.round = (args->>'round')::int and r.event = args->>'event';
    if used >= (args->>'limit')::int then return 'null'; end if;
    insert into pitwall.runs (player, round, event, score, input, result)
      values (pid, (args->>'round')::int, args->>'event', (args->>'score')::double precision, args->'input', args->'result');
    out := to_jsonb(used + 1);

  elsif op = 'bestRuns' then
    -- Don't send 30 days of lap replays to calculate the season table. For state,
    -- return full details only for the player who needs to see their own replays.
    select coalesce(jsonb_agg(to_jsonb(b)), '[]') into out from (
      select distinct on (r.round, r.event, r.player) r.round, r.event, p.id, p.team, p.color, r.score, r.id as run,
        case when not scores or p.id = pid then r.input end as input,
        case when not scores or p.id = pid then r.result end as result
      from pitwall.runs r join pitwall.players p on p.id = r.player
      where r.round between (args->>'from')::int and (args->>'to')::int
        and (args->>'event' is null or r.event = args->>'event')
        and (not scores or r.event <> 'long')
      order by r.round, r.event, r.player, case when r.event = 'trap' then -r.score else r.score end, r.id
    ) b;

  elsif op = 'leaguesOf' then
    select coalesce(jsonb_agg(jsonb_build_object('code', l.code, 'name', l.name,
      'size', (select count(*) from pitwall.members x where x.league = l.id))), '[]') into out
    from pitwall.leagues l join pitwall.members m on m.league = l.id where m.player = pid;

  elsif op = 'leagueMembers' then
    select l.id into lid from pitwall.leagues l join pitwall.members m on m.league = l.id where l.code = args->>'code' and m.player = pid;
    if lid is null then return 'null'; end if;
    select jsonb_agg(m.player) into out from pitwall.members m where m.league = lid;

  elsif op = 'createLeague' then
    perform pg_advisory_xact_lock(pid);
    if (select count(*) from pitwall.members m where m.player = pid) >= 10 then return 'false'; end if;
    insert into pitwall.leagues (code, name) values (args->>'code', args->>'name') returning id into lid;
    insert into pitwall.members values (lid, pid);
    out := 'true';

  elsif op = 'joinLeague' then
    select l.id into lid from pitwall.leagues l where l.code = args->>'code';
    if lid is null then return 'false'; end if;
    insert into pitwall.members values (lid, pid) on conflict do nothing;
    out := 'true';

  else
    raise exception 'unknown operation';
  end if;

  return coalesce(out, 'null');
end $$;

revoke all on function public.pitwall(text, text, jsonb) from public;
grant execute on function public.pitwall(text, text, jsonb) to anon;

-- After running this, store the hash of PITWALL_SECRET:
-- insert into pitwall.config values ('<sha256 hex of the secret>');
