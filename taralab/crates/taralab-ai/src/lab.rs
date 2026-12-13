//! The tools. Everything here runs on this computer, headless, against the person's script. Nothing is
//! changed in the real universe: `propose_edit` only records a proposal for the person to accept.

use crate::agent::ToolHost;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use taralab_core::Simulation;
use taralab_store::{build_simulation, new_build_config};
use taralab_things::Things;

const MAX_TICKS: u64 = 2000;
const MAX_RESULT_CHARS: usize = 6000;

#[derive(Debug, Clone)]
pub struct Proposal {
    pub why: String,
    pub script: String,
}

pub struct Lab {
    pub script: String,
    pub seed: u64,
    pub proposals: Vec<Proposal>,
    pub notes: Vec<String>,
}

impl Lab {
    pub fn new(script: &str, seed: u64) -> Lab {
        Lab {
            script: script.to_string(),
            seed,
            proposals: vec![],
            notes: vec![],
        }
    }
}

fn num(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(Value::as_f64)
}

fn overrides_of(args: &Value) -> Result<BTreeMap<String, f64>, String> {
    let mut m = BTreeMap::new();
    if let Some(o) = args.get("params").and_then(Value::as_object) {
        for (k, v) in o {
            m.insert(k.clone(), v.as_f64().ok_or_else(|| format!("param '{k}' must be a number"))?);
        }
    }
    Ok(m)
}

fn clip(mut s: String) -> String {
    if s.len() > MAX_RESULT_CHARS {
        let mut at = MAX_RESULT_CHARS;
        while !s.is_char_boundary(at) {
            at -= 1;
        }
        s.truncate(at);
        s.push_str("\n…(cut: ask for fewer ticks or a narrower question)");
    }
    s
}

struct RunResult {
    json: Value,
    finals: BTreeMap<String, f64>,
}

/// Builds the universe, applies control overrides, runs `ticks`, and summarises what happened.
fn run_once(script: &str, seed: u64, ticks: u64, overrides: &BTreeMap<String, f64>) -> RunResult {
    let mut sim: Simulation = build_simulation(&new_build_config(seed, script));
    if !overrides.is_empty() {
        if let Some(t) = sim.world_mut().get_mut::<Things>() {
            t.overrides = overrides.clone();
        }
    }
    let every = (ticks / 12).max(1);
    let mut series: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    let mut done = 0;
    while done < ticks {
        let n = every.min(ticks - done);
        sim.advance(n);
        done += n;
        for (k, v) in sim.collect_metrics() {
            series.entry(k).or_default().push((v * 1e4).round() / 1e4);
        }
    }
    let finals = sim.collect_metrics();
    let (error, log) = taralab_script::status(sim.world());
    let (mut warnings, mut unknown, mut rule_errors) = (vec![], vec![], vec![]);
    if let Some(t) = sim.world().get::<Things>() {
        warnings = t.warnings();
        unknown = overrides.keys().filter(|k| !t.params.contains_key(*k)).cloned().collect::<Vec<_>>();
        rule_errors = t
            .rules
            .iter()
            .filter_map(|r| r.error.as_ref().map(|e| format!("{}: {e}", r.name)))
            .collect::<Vec<_>>();
    }
    let json = json!({
        "ticks": ticks, "seed": seed, "overrides": overrides,
        "error": error, "rule_errors": rule_errors, "unknown_params": unknown, "warnings": warnings,
        "log": log.iter().take(5).collect::<Vec<_>>(),
        "final": finals, "series_every_ticks": every, "series": series,
    });
    RunResult { json, finals }
}

fn params_of(script: &str, seed: u64) -> Vec<Value> {
    let mut sim = build_simulation(&new_build_config(seed, script));
    sim.advance(1); // setup() runs on the first tick and defines the controls
    sim.world()
        .get::<Things>()
        .map(|t| {
            t.params
                .iter()
                .map(|(n, p)| json!({"name": n, "value": p.value, "min": p.min, "max": p.max, "about": p.about, "owner": p.owner}))
                .collect()
        })
        .unwrap_or_default()
}

impl ToolHost for Lab {
    fn specs(&self) -> Vec<Value> {
        let f = |name: &str, desc: &str, props: Value, req: &[&str]| json!({"type": "function", "function": {"name": name, "description": desc, "parameters": {"type": "object", "properties": props, "required": req}}});
        let params = json!({"type": "object", "description": "Control name -> value for this run only", "additionalProperties": {"type": "number"}});
        vec![
            f("read_script", "The universe's current Luau script.", json!({}), &[]),
            f("language_help", "The commands, rule formula functions and measurement ops a script may use.", json!({}), &[]),
            f("list_params", "The sliders (controls): name, current value, min, max, what it does, who owns it.", json!({}), &[]),
            f("run", "Run the universe headless and return final measurements plus a short series for each. Optionally set controls for this run.", json!({"ticks": {"type": "integer", "description": "1 to 2000, default 200"}, "seed": {"type": "integer"}, "params": params}), &[]),
            f("compare", "Run the universe twice with the same seed, once as it is and once changed (control values and/or a different script), and return both results and the difference in each final measurement.", json!({"ticks": {"type": "integer"}, "seed": {"type": "integer"}, "params": params, "script": {"type": "string", "description": "Optional full replacement script for the changed run"}}), &[]),
            f("propose_edit", "Suggest a change to the script. It is checked for errors, then shown to the person to accept or reject. Give the complete new script.", json!({"script": {"type": "string"}, "why": {"type": "string", "description": "One or two sentences on what it changes and why"}}), &["script", "why"]),
            f("note", "Save a short finding to the research log (what was changed, seed, result).", json!({"text": {"type": "string"}}), &["text"]),
        ]
    }

    fn call(&mut self, name: &str, args: &Value) -> Result<String, String> {
        let ticks = num(args, "ticks").map(|t| t as u64).unwrap_or(200).clamp(1, MAX_TICKS);
        let seed = num(args, "seed").map(|s| s as u64).unwrap_or(self.seed);
        match name {
            "read_script" => Ok(clip(self.script.clone())),
            "language_help" => {
                let sim = build_simulation(&new_build_config(1, ""));
                Ok(json!({
                    "language": "Luau. setup() runs once at tick 0; on_tick(t) each tick. math.random is removed: use random().",
                    "commands": sim.world().command_names(),
                    "metric_ops": ["count", "sum", "mean", "min", "max"],
                    "formula_functions": ["random()", "tick()", "min", "max", "abs", "sqrt", "floor", "clamp(x,lo,hi)", "if(c,a,b)", "ncount", "nsum", "nmean", "nmax", "nmin", "wsum", "wmean", "gcount", "gsum", "gmean", "gmax", "gmin"],
                    "notes": "Rules are formula strings, not Luau. Params resolve after thing properties.",
                })
                .to_string())
            }
            "list_params" => Ok(clip(json!(params_of(&self.script, self.seed)).to_string())),
            "run" => {
                let r = run_once(&self.script, seed, ticks, &overrides_of(args)?);
                Ok(clip(r.json.to_string()))
            }
            "compare" => {
                let over = overrides_of(args)?;
                let alt = args.get("script").and_then(Value::as_str);
                if over.is_empty() && alt.is_none() {
                    return Err("Give `params` or `script` for the changed run.".into());
                }
                let a = run_once(&self.script, seed, ticks, &BTreeMap::new());
                let b = run_once(alt.unwrap_or(&self.script), seed, ticks, &over);
                let mut diff = BTreeMap::new();
                for (k, bv) in &b.finals {
                    if let Some(av) = a.finals.get(k) {
                        diff.insert(k.clone(), json!({"before": av, "after": bv, "change": bv - av}));
                    }
                }
                Ok(clip(
                    json!({"seed": seed, "ticks": ticks, "difference": diff, "before": a.json, "after": b.json}).to_string(),
                ))
            }
            "propose_edit" => {
                let script = args.get("script").and_then(Value::as_str).ok_or("`script` is required")?;
                let why = args.get("why").and_then(Value::as_str).unwrap_or("").to_string();
                let r = run_once(script, self.seed, 5, &BTreeMap::new());
                if let Some(e) = r.json["error"].as_str() {
                    return Err(format!("That script fails: {e}. Fix it and propose again."));
                }
                if let Some(e) = r.json["rule_errors"].as_array().and_then(|a| a.first()) {
                    return Err(format!("A rule fails: {e}. Fix it and propose again."));
                }
                self.proposals.push(Proposal {
                    why,
                    script: script.to_string(),
                });
                Ok("Recorded. The person will see the change and decide whether to apply it.".into())
            }
            "note" => {
                let t = args.get("text").and_then(Value::as_str).ok_or("`text` is required")?;
                self.notes.push(t.chars().take(1000).collect());
                Ok("Saved to the research log.".into())
            }
            other => Err(format!("unknown tool '{other}'")),
        }
    }
}
