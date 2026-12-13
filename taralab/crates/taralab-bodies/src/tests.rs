use super::*;
use taralab_core::{Config, Simulation};
use taralab_things::ThingsModule;

fn sim() -> Simulation {
    let mut s = Simulation::new(Config::default());
    s.add_module(ThingsModule);
    s.add_module(BodiesModule);
    s
}

fn call(s: &mut Simulation, name: &str, args: Value) -> Value {
    s.world_mut().call(name, &args).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn at(s: &Simulation, id: u64, p: &str) -> f64 {
    s.world().get::<Things>().unwrap().things[&id].props[p].as_f64().unwrap()
}

fn body(s: &mut Simulation, args: Value) -> u64 {
    call(s, "body", args).as_u64().unwrap()
}

#[test]
fn a_dropped_ball_falls_as_half_g_t_squared() {
    let mut s = sim();
    let id = body(&mut s, json!({"radius": 0.2, "at": {"x": 0, "y": 0, "z": 10}}));
    s.advance(60); // one second at 60 ticks a second
    let expect = 10.0 - 0.5 * 9.81;
    assert!((at(&s, id, "z") - expect).abs() < 0.02, "z {} vs {}", at(&s, id, "z"), expect);
    assert!((at(&s, id, "vz") + 9.81).abs() < 0.05);
}

#[test]
fn a_ball_bounces_back_to_e_squared_of_its_height() {
    let mut s = sim();
    call(&mut s, "floor", json!({}));
    let id = body(&mut s, json!({"radius": 0.5, "at": {"z": 5.5}, "restitution": 0.8}));
    let (mut apex, mut hit, mut prev) = (0.0f64, false, 5.5);
    for _ in 0..600 {
        s.advance(1);
        let z = at(&s, id, "z");
        if z < 0.6 {
            hit = true;
        }
        if hit && z > apex {
            apex = z;
        }
        if hit && z < prev && apex > 1.0 && prev < apex - 0.05 {
            break;
        }
        prev = z;
    }
    // the rebound rises 0.8^2 of the 5 m fall
    assert!(hit);
    assert!((apex - 0.5 - 3.2).abs() < 0.15, "apex {apex}");
}

#[test]
fn an_elastic_head_on_collision_swaps_velocities_and_keeps_momentum_and_energy() {
    let mut s = sim();
    call(&mut s, "physics", json!({"gravity": 0}));
    let a = body(
        &mut s,
        json!({"radius": 0.5, "mass": 1, "at": {"x": -3}, "velocity": {"x": 2}, "restitution": 1}),
    );
    let b = body(&mut s, json!({"radius": 0.5, "mass": 1, "at": {"x": 0}, "restitution": 1}));
    s.advance(180);
    assert!(at(&s, a, "vx").abs() < 0.05, "a {}", at(&s, a, "vx"));
    assert!((at(&s, b, "vx") - 2.0).abs() < 0.05, "b {}", at(&s, b, "vx"));
    let m = s.world().get::<Bodies>().unwrap();
    assert!((m.momentum().0 - 2.0).abs() < 1e-6);
    assert!((m.kinetic() - 2.0).abs() < 0.06, "kinetic {}", m.kinetic());
}

#[test]
fn a_ball_rolls_down_a_slope_at_five_sevenths_g_sin_theta() {
    let mut s = sim();
    let th = 20f64.to_radians();
    let g = 9.81;
    call(&mut s, "physics", json!({"gravity": {"x": g * th.sin(), "y": 0, "z": -g * th.cos()}}));
    call(&mut s, "floor", json!({"friction": 1.0}));
    let id = body(&mut s, json!({"radius": 0.2, "mass": 1, "at": {"z": 0.2}, "friction": 1.0}));
    s.advance(90); // 1.5 s
    let t = 1.5;
    let expect = 0.5 * (5.0 / 7.0) * g * th.sin() * t * t;
    assert!((at(&s, id, "x") - expect).abs() < expect * 0.05, "x {} vs {}", at(&s, id, "x"), expect);
    // rolling without slipping: spin = v / r
    let w = s.world().get::<Bodies>().unwrap().bodies[0].w.len();
    let v = at(&s, id, "speed");
    assert!((w * 0.2 - v).abs() < v * 0.08, "spin*r {} vs v {}", w * 0.2, v);
}

#[test]
fn a_sliding_box_stops_in_v_squared_over_two_mu_g() {
    let mut s = sim();
    call(&mut s, "floor", json!({"friction": 0.4}));
    let id = body(
        &mut s,
        json!({"shape": "box", "size": {"x": 0.5, "y": 0.5, "z": 0.5}, "at": {"z": 0.25}, "velocity": {"x": 3}, "friction": 0.4}),
    );
    s.advance(240);
    let expect = 9.0 / (2.0 * 0.4 * 9.81);
    assert!((at(&s, id, "x") - expect).abs() < expect * 0.06, "x {} vs {}", at(&s, id, "x"), expect);
    assert!(at(&s, id, "speed") < 0.01);
    assert!((at(&s, id, "z") - 0.25).abs() < 0.01);
}

#[test]
fn a_pendulum_swings_with_its_period() {
    let mut s = sim();
    let (l, th0) = (1.0f64, 5f64.to_radians());
    let id = body(&mut s, json!({"radius": 0.05, "mass": 1, "at": {"x": l * th0.sin(), "z": 3.0 - l * th0.cos()}}));
    call(
        &mut s,
        "joint",
        json!({"kind": "distance", "a": id, "at": {"x": l * th0.sin(), "z": 3.0 - l * th0.cos()}, "to": {"x": 0, "z": 3}}),
    );
    let mut crossings = Vec::new();
    let mut prev = at(&s, id, "x");
    for k in 1..=900 {
        s.advance(1);
        let x = at(&s, id, "x");
        if prev > 0.0 && x <= 0.0 {
            crossings.push((k as f64 - 1.0 + prev / (prev - x)) / 60.0);
        }
        prev = x;
    }
    assert!(crossings.len() >= 5, "{crossings:?}");
    let period = (crossings[crossings.len() - 1] - crossings[0]) / (crossings.len() - 1) as f64;
    let expect = 2.0 * std::f64::consts::PI * (l / 9.81).sqrt() * (1.0 + th0 * th0 / 16.0);
    assert!((period - expect).abs() < expect * 0.015, "period {period} vs {expect}");
}

#[test]
fn a_stack_of_boxes_stands() {
    let mut s = sim();
    call(&mut s, "floor", json!({"friction": 0.6}));
    let ids: Vec<u64> = (0..3)
        .map(|k| {
            body(
                &mut s,
                json!({"shape": "box", "size": {"x": 1, "y": 1, "z": 1}, "mass": 10, "at": {"z": 0.5 + k as f64}, "friction": 0.6}),
            )
        })
        .collect();
    s.advance(240);
    for (k, id) in ids.iter().enumerate() {
        assert!(at(&s, *id, "x").abs() < 0.02 && at(&s, *id, "y").abs() < 0.02, "box {k} slid");
        assert!((at(&s, *id, "z") - (0.5 + k as f64)).abs() < 0.03, "box {k} z {}", at(&s, *id, "z"));
    }
}

#[test]
fn a_ball_dropped_on_a_fixed_box_rests_on_it() {
    let mut s = sim();
    body(
        &mut s,
        json!({"shape": "box", "size": {"x": 4, "y": 4, "z": 1}, "static": true, "at": {"z": 0.5}}),
    );
    let id = body(&mut s, json!({"radius": 0.25, "at": {"x": 0.3, "z": 3}, "restitution": 0.0}));
    s.advance(300);
    assert!((at(&s, id, "z") - 1.25).abs() < 0.02, "z {}", at(&s, id, "z"));
}

#[test]
fn a_rule_can_hold_a_body_up_by_setting_a_force() {
    // coupling: rules write fz, the body obeys. 2 kg weighs 19.62 N.
    let mut s = sim();
    let held = body(&mut s, json!({"radius": 0.2, "mass": 2, "at": {"z": 5}, "props": {"held": 1}}));
    let free = body(&mut s, json!({"radius": 0.2, "mass": 2, "at": {"x": 3, "z": 5}}));
    call(
        &mut s,
        "add_rule",
        json!({"name": "hover", "kind": "rigid", "when": "held == 1", "set": {"fz": "19.62"}}),
    );
    s.advance(60);
    assert!((at(&s, held, "z") - 5.0).abs() < 0.01, "held {}", at(&s, held, "z"));
    assert!(at(&s, free, "z") < 4.6);
}

#[test]
fn a_rope_holds_a_hanging_ball_but_only_when_stretched() {
    let mut s = sim();
    let id = body(&mut s, json!({"radius": 0.1, "mass": 1, "at": {"z": 3}}));
    call(&mut s, "joint", json!({"kind": "rope", "a": id, "at": {"z": 3}, "to": {"z": 4}}));
    s.advance(180);
    // the rope is 1 m: the ball falls until it is taut, then hangs there
    assert!((at(&s, id, "z") - 3.0).abs() < 0.02, "z {}", at(&s, id, "z"));
}

#[test]
fn runs_repeat_exactly_and_survive_a_snapshot() {
    let run = || {
        let mut s = sim();
        call(&mut s, "floor", json!({}));
        for k in 0..6 {
            body(&mut s, json!({"radius": 0.4, "at": {"x": 0.1 * k as f64, "z": 1.0 + 1.0 * k as f64}}));
        }
        s.advance(200);
        s
    };
    let (a, b) = (run(), run());
    assert_eq!(a.snapshot().unwrap().state, b.snapshot().unwrap().state);
    let snap = a.snapshot().unwrap();
    let mut c = sim();
    c.restore(&snap).unwrap();
    c.advance(30);
    let mut d = run();
    d.advance(30);
    assert_eq!(c.snapshot().unwrap().state, d.snapshot().unwrap().state);
}

#[test]
fn bad_input_explains_itself() {
    let mut s = sim();
    let e = s.world_mut().call("body", &json!({"shape": "cone"})).unwrap_err();
    assert!(e.contains("sphere"), "{e}");
    let e = s.world_mut().call("joint", &json!({"a": 99, "at": {}})).unwrap_err();
    assert!(e.contains("not a rigid body"), "{e}");
    assert!(s.world_mut().call("body", &json!({"radius": -1})).is_err());
}
