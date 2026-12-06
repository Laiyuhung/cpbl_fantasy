-- 還原 20261211_matchup_infinite_rates.sql：把兩個函式改回「0 局時 ERA／WHIP 一律當 0.00 比較」的原始定義（逐字備份）。
begin;

CREATE OR REPLACE FUNCTION public.update_matchup_scores()
 RETURNS void
 LANGUAGE plpgsql
AS $function$DECLARE
    _matchup RECORD;
    _cat_text TEXT; _full_name TEXT; _abbrev TEXT; _col_name TEXT; _weight NUMERIC;
    _val_a NUMERIC; _val_b NUMERIC;
    _score_a NUMERIC; _score_b NUMERIC;
    _ties_count INTEGER;
    _stats_a JSONB; _stats_b JSONB;
    _is_finished BOOLEAN;
    
    _min_ip NUMERIC;
    _outs_a NUMERIC; _outs_b NUMERIC;
    _min_outs NUMERIC;
    _under_ip_a BOOLEAN; _under_ip_b BOOLEAN;

    -- 權重快取
    _weights_cache JSONB;

    _lower_is_better TEXT[] := ARRAY[
        'p_l', 'p_rl', 'p_bb', 'p_ibb', 'p_hbp', 'p_h', 'p_hr', 'p_ra', 'p_er', 'p_era', 'p_whip', 'p_bb/9', 'p_h/9', 'p_obpa', 
        'b_k', 'b_cs', 'b_gidp', 'b_e'
    ];
    
    -- 當前台灣時間
    _now_tp DATE := (NOW() AT TIME ZONE 'Asia/Taipei')::DATE;
BEGIN
    RAISE NOTICE '🚀 [TARGETED OPTIMIZATION] 開始執行當週結算邏輯...';

    FOR _matchup IN
        SELECT 
            m.id, m.league_id, m.week_number, m.manager_id_a, m.manager_id_b, m.end_date, m.start_date,
            ls.scoring_type, ls.batter_stat_categories, ls.pitcher_stat_categories,
            ls.min_innings_pitched_per_week,
            row_to_json(sa.*)::jsonb as stats_a,
            row_to_json(sb.*)::jsonb as stats_b
        FROM public.league_matchups m
        JOIN public.league_settings ls ON m.league_id = ls.league_id
        LEFT JOIN public.v_weekly_manager_stats sa ON (sa.league_id = m.league_id AND sa.manager_id = m.manager_id_a AND sa.week_number = m.week_number)
        LEFT JOIN public.v_weekly_manager_stats sb ON (sb.league_id = m.league_id AND sb.manager_id = m.manager_id_b AND sb.week_number = m.week_number)
        WHERE NOT EXISTS (SELECT 1 FROM public.archived_leagues al WHERE al.league_id = m.league_id) AND (
    -- 1. 處理「正在進行中」的週次
    (_now_tp >= m.start_date AND _now_tp <= m.end_date)
    OR 
    -- 2. 處理「剛結束 n 天內」的週次 (例如 n=3)
    (_now_tp > m.end_date AND _now_tp <= m.end_date + INTERVAL '7 days')
    OR
    -- 3. 安全機制：如果勝負還沒裁定 (winner_manager_id 為空)，也強制重算
    (m.winner_manager_id IS NULL AND m.manager_id_b IS NOT NULL)
    )
    
    LOOP
        _score_a := 0; _score_b := 0; _ties_count := 0;
        -- 在當週結算中，_is_finished 通常為 false，除非是該週最後一天的午夜
        _is_finished := _now_tp > _matchup.end_date;
        _stats_a := COALESCE(_matchup.stats_a, '{}'::jsonb);
        _stats_b := COALESCE(_matchup.stats_b, '{}'::jsonb);

        -- 一次性抓取權重，Key 加上類別前綴以區分打投同名項目
        SELECT jsonb_object_agg(category_type || '_' || category_name, weight) 
        INTO _weights_cache
        FROM public.league_stat_category_weights 
        WHERE league_id = _matchup.league_id;

        -- 1. IP 門檻
        _min_ip := COALESCE(_matchup.min_innings_pitched_per_week::INTEGER, 0);
        _min_outs := _min_ip * 3; 
        _outs_a := COALESCE((_stats_a ->> 'p_outs')::NUMERIC, 0);
        _outs_b := COALESCE((_stats_b ->> 'p_outs')::NUMERIC, 0);
        
        _under_ip_a := (_is_finished AND _outs_a < _min_outs);
        _under_ip_b := (_is_finished AND _outs_b < _min_outs);

        -- 2. 打擊項目
        FOR _cat_text IN SELECT jsonb_array_elements_text(_matchup.batter_stat_categories) LOOP
            _full_name := trim(_cat_text); 
            _abbrev := lower(substring(_cat_text FROM '\(([^)]+)\)$'));   
            _col_name := 'b_' || replace(replace(_abbrev, '+', ''), ' ', '');
            
            _val_a := COALESCE((_stats_a ->> _col_name)::NUMERIC, 0);
            _val_b := COALESCE((_stats_b ->> _col_name)::NUMERIC, 0);

            IF _matchup.scoring_type = 'Head-to-Head Fantasy Points' THEN
                _weight := COALESCE((_weights_cache ->> ('batter_' || _full_name))::NUMERIC, 0);
                _score_a := _score_a + (_val_a * _weight);
                _score_b := _score_b + (_val_b * _weight);
            ELSE
                SELECT * FROM public.fn_compare_category_scores(_col_name, _val_a, _val_b, _lower_is_better, _score_a, _score_b, _ties_count) 
                INTO _score_a, _score_b, _ties_count;
            END IF;
        END LOOP;

        -- 3. 投手項目
        FOR _cat_text IN SELECT jsonb_array_elements_text(_matchup.pitcher_stat_categories) LOOP
            _full_name := trim(_cat_text); 
            _abbrev := lower(substring(_cat_text FROM '\(([^)]+)\)$'));
            _abbrev := replace(replace(replace(_abbrev, '+', ''), ' ', ''), '/', '');
            _col_name := 'p_' || _abbrev;
            
            IF _abbrev = 'ip' THEN 
                _val_a := _outs_a / 3.0; _val_b := _outs_b / 3.0;
                _col_name := 'p_ip'; 
            ELSIF _abbrev = 'out' THEN
                _val_a := _outs_a; _val_b := _outs_b;
                _col_name := 'p_outs';
            ELSIF _abbrev = 'kbb' THEN
                _col_name := 'p_k/bb';
                _val_a := COALESCE((_stats_a ->> 'p_k/bb')::NUMERIC, 0);
                _val_b := COALESCE((_stats_b ->> 'p_k/bb')::NUMERIC, 0);
                IF _matchup.scoring_type != 'Head-to-Head Fantasy Points' THEN
                    IF COALESCE((_stats_a ->> 'p_bb')::NUMERIC, 0) = 0 AND COALESCE((_stats_a ->> 'p_k')::NUMERIC, 0) > 0 THEN _val_a := 999999; END IF;
                    IF COALESCE((_stats_b ->> 'p_bb')::NUMERIC, 0) = 0 AND COALESCE((_stats_b ->> 'p_k')::NUMERIC, 0) > 0 THEN _val_b := 999999; END IF;
                END IF;
            ELSE
                IF _abbrev = 'k9' THEN _col_name := 'p_k/9';
                ELSIF _abbrev = 'bb9' THEN _col_name := 'p_bb/9';
                ELSIF _abbrev = 'h9' THEN _col_name := 'p_h/9';
                END IF;
                _val_a := COALESCE((_stats_a ->> _col_name)::NUMERIC, 0);
                _val_b := COALESCE((_stats_b ->> _col_name)::NUMERIC, 0);
            END IF;

            IF _matchup.scoring_type = 'Head-to-Head Fantasy Points' THEN
                _weight := COALESCE((_weights_cache ->> ('pitcher_' || _full_name))::NUMERIC, 0);
                IF NOT _under_ip_a THEN _score_a := _score_a + ROUND((_val_a * _weight), 2); END IF;
                IF NOT _under_ip_b THEN _score_b := _score_b + ROUND((_val_b * _weight), 2); END IF;
            ELSE
                IF _under_ip_a AND _under_ip_b THEN 
                    _ties_count := _ties_count + 1;
                ELSIF _under_ip_a THEN 
                    _score_b := _score_b + 1;
                ELSIF _under_ip_b THEN 
                    _score_a := _score_a + 1;
                ELSE
                    SELECT * FROM public.fn_compare_category_scores(_col_name, _val_a, _val_b, _lower_is_better, _score_a, _score_b, _ties_count) 
                    INTO _score_a, _score_b, _ties_count;
                END IF;
            END IF;
        END LOOP;
        
        -- 4. 執行更新
        UPDATE public.league_matchups SET 
            score_a = _score_a, 
            score_b = _score_b, 
            tie_categories_count = CASE WHEN _matchup.scoring_type = 'Head-to-Head' THEN _ties_count ELSE 0 END,
            winner_manager_id = CASE 
                WHEN NOT _is_finished THEN NULL 
                WHEN manager_id_b IS NULL THEN manager_id_a 
                WHEN _score_a > _score_b THEN manager_id_a
                WHEN _score_b > _score_a THEN manager_id_b
                ELSE NULL END,
            is_tie = CASE WHEN NOT _is_finished THEN FALSE WHEN manager_id_b IS NOT NULL AND _score_a = _score_b THEN TRUE ELSE FALSE END,
            updated_at = NOW()
        WHERE id = _matchup.id;

    END LOOP;
END;$function$;

CREATE OR REPLACE FUNCTION public.archive_matchup_categories()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  m record;
  cat text; full_name text; abbrev text; col text; w numeric; weights jsonb;
  va numeric; vb numeric; sa numeric; sb numeric; ties integer;
  outs_a numeric; outs_b numeric; min_outs numeric; under_a boolean; under_b boolean;
  stats_a jsonb; stats_b jsonb; res text; pa numeric; pb numeric; ord integer;
  n integer := 0;
  lower_list text[] := ARRAY[
    'p_l', 'p_rl', 'p_bb', 'p_ibb', 'p_hbp', 'p_h', 'p_hr', 'p_ra', 'p_er', 'p_era', 'p_whip', 'p_bb/9', 'p_h/9', 'p_obpa',
    'b_k', 'b_cs', 'b_gidp', 'b_e'
  ];
  is_fp boolean;
begin
  delete from public.archived_matchup_categories where league_id in (select league_id from public.archived_leagues);

  for m in
    select mt.id, mt.league_id, mt.week_number, mt.manager_id_a, mt.manager_id_b,
           ls.scoring_type, ls.batter_stat_categories, ls.pitcher_stat_categories, ls.min_innings_pitched_per_week,
           (select to_jsonb(s) from public.archived_weekly_manager_stats s where s.league_id = mt.league_id and s.manager_id = mt.manager_id_a and s.week_number = mt.week_number) as sa_json,
           (select to_jsonb(s) from public.archived_weekly_manager_stats s where s.league_id = mt.league_id and s.manager_id = mt.manager_id_b and s.week_number = mt.week_number) as sb_json
    from public.league_matchups mt
    join public.league_settings ls on ls.league_id = mt.league_id
    where mt.league_id in (select league_id from public.archived_leagues)
      and mt.manager_id_b is not null
  loop
    stats_a := coalesce(m.sa_json, '{}'::jsonb);
    stats_b := coalesce(m.sb_json, '{}'::jsonb);
    is_fp := m.scoring_type = 'Head-to-Head Fantasy Points';
    select jsonb_object_agg(category_type || '_' || category_name, weight) into weights
      from public.league_stat_category_weights where league_id = m.league_id;
    min_outs := coalesce(m.min_innings_pitched_per_week::integer, 0) * 3;
    outs_a := coalesce((stats_a ->> 'p_outs')::numeric, 0);
    outs_b := coalesce((stats_b ->> 'p_outs')::numeric, 0);
    under_a := outs_a < min_outs;
    under_b := outs_b < min_outs;
    ord := 0;

    -- 打擊類別
    for cat in select jsonb_array_elements_text(m.batter_stat_categories) loop
      ord := ord + 1;
      full_name := trim(cat);
      abbrev := lower(substring(cat from '\(([^)]+)\)$'));
      col := 'b_' || replace(replace(abbrev, '+', ''), ' ', '');
      va := coalesce((stats_a ->> col)::numeric, 0);
      vb := coalesce((stats_b ->> col)::numeric, 0);
      select * into sa, sb, ties from public.fn_compare_category_scores(col, va, vb, lower_list, 0::numeric, 0::numeric, 0);
      res := case when sa = 1 then 'a' when sb = 1 then 'b' else 'tie' end;
      if is_fp then
        w := coalesce((weights ->> ('batter_' || full_name))::numeric, 0);
        pa := va * w; pb := vb * w;
      else
        pa := sa; pb := sb;
      end if;
      insert into public.archived_matchup_categories (matchup_id, league_id, week_number, category_type, category_name, col_name, sort_order, value_a, value_b, result, points_a, points_b, under_ip_a, under_ip_b)
      values (m.id, m.league_id, m.week_number, 'batter', full_name, col, ord, va, vb, res, pa, pb, false, false);
      n := n + 1;
    end loop;

    -- 投手類別
    for cat in select jsonb_array_elements_text(m.pitcher_stat_categories) loop
      ord := ord + 1;
      full_name := trim(cat);
      abbrev := lower(substring(cat from '\(([^)]+)\)$'));
      abbrev := replace(replace(replace(abbrev, '+', ''), ' ', ''), '/', '');
      col := 'p_' || abbrev;
      if abbrev = 'ip' then
        va := outs_a / 3.0; vb := outs_b / 3.0; col := 'p_ip';
      elsif abbrev = 'out' then
        va := outs_a; vb := outs_b; col := 'p_outs';
      elsif abbrev = 'kbb' then
        col := 'p_k/bb';
        va := coalesce((stats_a ->> 'p_k/bb')::numeric, 0);
        vb := coalesce((stats_b ->> 'p_k/bb')::numeric, 0);
        if not is_fp then
          if coalesce((stats_a ->> 'p_bb')::numeric, 0) = 0 and coalesce((stats_a ->> 'p_k')::numeric, 0) > 0 then va := 999999; end if;
          if coalesce((stats_b ->> 'p_bb')::numeric, 0) = 0 and coalesce((stats_b ->> 'p_k')::numeric, 0) > 0 then vb := 999999; end if;
        end if;
      else
        if abbrev = 'k9' then col := 'p_k/9';
        elsif abbrev = 'bb9' then col := 'p_bb/9';
        elsif abbrev = 'h9' then col := 'p_h/9';
        end if;
        va := coalesce((stats_a ->> col)::numeric, 0);
        vb := coalesce((stats_b ->> col)::numeric, 0);
      end if;

      if under_a and under_b then
        res := 'tie';
      elsif under_a then
        res := 'b';
      elsif under_b then
        res := 'a';
      else
        select * into sa, sb, ties from public.fn_compare_category_scores(col, va, vb, lower_list, 0::numeric, 0::numeric, 0);
        res := case when sa = 1 then 'a' when sb = 1 then 'b' else 'tie' end;
      end if;

      if is_fp then
        w := coalesce((weights ->> ('pitcher_' || full_name))::numeric, 0);
        pa := case when under_a then 0 else round(va * w, 2) end;
        pb := case when under_b then 0 else round(vb * w, 2) end;
      else
        pa := case when res = 'a' then 1 else 0 end;
        pb := case when res = 'b' then 1 else 0 end;
      end if;
      insert into public.archived_matchup_categories (matchup_id, league_id, week_number, category_type, category_name, col_name, sort_order, value_a, value_b, result, points_a, points_b, under_ip_a, under_ip_b)
      values (m.id, m.league_id, m.week_number, 'pitcher', full_name, col, ord, va, vb, res, pa, pb, under_a, under_b);
      n := n + 1;
    end loop;
  end loop;
  return n;
end;
$function$;

commit;
