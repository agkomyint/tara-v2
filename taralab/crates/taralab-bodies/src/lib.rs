//! Rigid bodies: spheres and boxes that collide, slide, roll, bounce, stack and hang on joints.
//!
//! Every body is also a Thing, so it is drawn by the 3D view and rules can read it: `x y z`, `vx vy vz`,
//! `speed`, `heading` (yaw), `pitch`, `roll`. Rules can act on a body by setting `fx fy fz` (a force, newtons,
//! applied every tick while set), `tx ty tz` (a torque), or by setting `vx vy vz` (the body takes the new velocity).
//! That is how a rule couples a body to anything else: drag from the air, buoyancy from water, a push from a crowd.
//!
//! Commands: `physics{gravity, substeps}`, `floor{height, friction, restitution}`, `body{...}`, `joint{...}`,
//! `push{id, impulse}`, `body_info{id}`.
mod math;
mod solver;

pub use math::{Q, V};
pub use solver::{Bodies, Body, Floor, Joint, JointKind, Shape};

use serde_json::{json, Value};
use taralab_core::{Builder, Context, Module, Stage, System, World};
use taralab_things::Things;

pub const MODULE: &str = "bodies";

pub struct BodiesModule;

impl Module for BodiesModule {
    fn name(&self) -> &str {
        MODULE
    }
    fn build(&self, b: &mut Builder) {
        b.world.insert_persistent("bodies", Bodies::default());
        register_commands(b.world);
        b.add_system(Stage::Update, BodySystem);
        b.add_metric_source(|w| {
            let Some(s) = w.get::<Bodies>() else { return Vec::new() };
            if s.bodies.is_empty() {
                return Vec::new();
            }
            let m = s.momentum();
            vec![
                ("bodies.count".into(), s.bodies.iter().filter(|b| b.alive).count() as f64),
                ("bodies.kinetic_j".into(), s.kinetic()),
                ("bodies.potential_j".into(), s.potential()),
                ("bodies.energy_j".into(), s.kinetic() + s.potential()),
                ("bodies.momentum_x".into(), m.0),
                ("bodies.momentum_y".into(), m.1),
                ("bodies.momentum_z".into(), m.2),
            ]
        });
    }
}

struct BodySystem;

fn prop(t: &taralab_things::Thing, k: &str) -> Option<f64> {
    t.props.get(k).and_then(Value::as_f64)
}

impl System for BodySystem {
    fn name(&self) -> &str {
        "bodies.step"
    }
    fn run(&mut self, ctx: &mut Context) {
        let Some(mut s) = ctx.world.take::<Bodies>() else { return };
        if s.bodies.is_empty() {
            ctx.world.put(s);
            return;
        }
        let n = s.bodies.len();
        let mut force = vec![V::ZERO; n];
        let mut torque = vec![V::ZERO; n];
        if let Some(things) = ctx.world.get::<Things>() {
            for (k, b) in s.bodies.iter_mut().enumerate() {
                let Some(t) = things.things.get(&b.thing) else {
                    b.alive = false;
                    continue;
                };
                if b.fixed {
                    continue;
                }
                let adopt = |cur: f64, last: f64, p: Option<f64>| match p {
                    Some(v) if (v - last).abs() > 1e-9 => v,
                    _ => cur,
                };
                b.v = V(
                    adopt(b.v.0, b.last_v.0, prop(t, "vx")),
                    adopt(b.v.1, b.last_v.1, prop(t, "vy")),
                    adopt(b.v.2, b.last_v.2, prop(t, "vz")),
                );
                force[k] = V(prop(t, "fx").unwrap_or(0.0), prop(t, "fy").unwrap_or(0.0), prop(t, "fz").unwrap_or(0.0));
                torque[k] = V(prop(t, "tx").unwrap_or(0.0), prop(t, "ty").unwrap_or(0.0), prop(t, "tz").unwrap_or(0.0));
            }
        }
        s.step(ctx.dt, &force, &torque);
        if let Some(things) = ctx.world.get_mut::<Things>() {
            for b in s.bodies.iter_mut() {
                if !b.alive {
                    continue;
                }
                b.last_v = b.v;
                write_thing(things, b);
            }
        }
        ctx.world.put(s);
    }
}

fn num(v: f64) -> Value {
    if v.is_finite() {
        json!(v)
    } else {
        json!(0.0)
    }
}

fn write_thing(things: &mut Things, b: &Body) {
    let Some(t) = things.things.get_mut(&b.thing) else { return };
    let (roll, pitch, yaw) = b.q.euler();
    let p = &mut t.props;
    p.insert("x".into(), num(b.x.0));
    p.insert("y".into(), num(b.x.1));
    p.insert("z".into(), num(b.x.2));
    if !b.fixed {
        p.insert("vx".into(), num(b.v.0));
        p.insert("vy".into(), num(b.v.1));
        p.insert("vz".into(), num(b.v.2));
        p.insert("speed".into(), num(b.v.len()));
    }
    p.insert("heading".into(), num(yaw));
    p.insert("pitch".into(), num(pitch));
    p.insert("roll".into(), num(roll));
}

// ---- commands ----

fn vec3(a: &Value, key: &str) -> Result<Option<V>, String> {
    match a.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Object(m)) => {
            let g = |k: &str| m.get(k).and_then(Value::as_f64).unwrap_or(0.0);
            Ok(Some(V(g("x"), g("y"), g("z"))))
        }
        Some(Value::Array(v)) if v.len() == 3 && v.iter().all(Value::is_number) => {
            Ok(Some(V(v[0].as_f64().unwrap(), v[1].as_f64().unwrap(), v[2].as_f64().unwrap())))
        }
        Some(_) => Err(format!("'{key}' must be a point like {{x = 0, y = 0, z = 1}}")),
    }
}

fn f(a: &Value, key: &str) -> Option<f64> {
    a.get(key).and_then(Value::as_f64)
}

fn state_mut(w: &mut World) -> Result<&mut Bodies, String> {
    w.get_mut::<Bodies>().ok_or_else(|| "this universe has no rigid bodies".to_string())
}

fn body_id(w: &World, a: &Value, key: &str) -> Result<usize, String> {
    let id = a
        .get(key)
        .and_then(Value::as_u64)
        .ok_or_else(|| format!("needs '{key}' (the id that body{{}} returned)"))?;
    w.get::<Bodies>()
        .and_then(|s| s.find(id))
        .ok_or_else(|| format!("thing {id} is not a rigid body"))
}

fn register_commands(w: &mut World) {
    w.register_command("physics", |w, a| {
        let s = state_mut(w)?;
        match a.get("gravity") {
            Some(Value::Number(n)) => s.gravity = V(0.0, 0.0, -n.as_f64().unwrap_or(9.81)),
            Some(_) => s.gravity = vec3(a, "gravity")?.unwrap(),
            None => {}
        }
        if let Some(n) = f(a, "substeps") {
            if !(1.0..=200.0).contains(&n) {
                return Err("substeps must be between 1 and 200 (more = stiffer stacks, slower)".into());
            }
            s.substeps = n as usize;
        }
        if let Some(n) = f(a, "iterations") {
            if !(1.0..=100.0).contains(&n) {
                return Err("iterations must be between 1 and 100".into());
            }
            s.iterations = n as usize;
        }
        Ok(json!({"gravity": [s.gravity.0, s.gravity.1, s.gravity.2], "substeps": s.substeps}))
    });

    w.register_command("floor", |w, a| {
        let s = state_mut(w)?;
        if a.get("off").and_then(Value::as_bool).unwrap_or(false) {
            s.floor = None;
        } else {
            s.floor = Some(Floor {
                height: f(a, "height").unwrap_or(0.0),
                friction: f(a, "friction").unwrap_or(0.6),
                restitution: f(a, "restitution").unwrap_or(1.0),
            });
        }
        Ok(json!(true))
    });

    w.register_command("body", |w, a| {
        let shape_name = a.get("shape").and_then(Value::as_str).unwrap_or("sphere");
        let fixed = a.get("static").and_then(Value::as_bool).unwrap_or(false);
        let (shape, volume, extent) = match shape_name {
            "sphere" => {
                let r = f(a, "radius").unwrap_or(0.5);
                if r <= 0.0 {
                    return Err("radius must be above zero".into());
                }
                (Shape::Sphere { r }, 4.0 / 3.0 * std::f64::consts::PI * r * r * r, 2.0 * r)
            }
            "box" | "cube" => {
                let size = vec3(a, "size")?.unwrap_or(V(1.0, 1.0, 1.0));
                if size.0 <= 0.0 || size.1 <= 0.0 || size.2 <= 0.0 {
                    return Err("every side of size must be above zero".into());
                }
                (Shape::Box { h: size * 0.5 }, size.0 * size.1 * size.2, size.0.max(size.1).max(size.2))
            }
            other => return Err(format!("shape must be \"sphere\" or \"box\", not \"{other}\"")),
        };
        let mass = match (f(a, "mass"), f(a, "density")) {
            (Some(m), _) => m,
            (None, Some(d)) => d * volume,
            (None, None) => 1000.0 * volume,
        };
        if !fixed && mass <= 0.0 {
            return Err("mass must be above zero".into());
        }
        let at = vec3(a, "at")?.unwrap_or(V::ZERO);
        let rot = vec3(a, "rotate")?.unwrap_or(V::ZERO);
        let mut props = serde_json::Map::new();
        if let Some(Value::Object(extra)) = a.get("props") {
            for (k, v) in extra {
                props.insert(k.clone(), v.clone());
            }
        }
        props.insert("shape".into(), json!(if shape_name == "sphere" { "sphere" } else { "cube" }));
        props.insert("size".into(), json!(extent));
        props.insert("mass".into(), json!(mass));
        let kind = a.get("kind").and_then(Value::as_str).unwrap_or("rigid").to_string();
        let id = w
            .call("spawn", &json!({"kind": kind, "props": Value::Object(props)}))?
            .as_u64()
            .ok_or("spawn failed")?;
        let mut b = Body::new(id, shape, mass, fixed);
        b.x = at;
        b.q = Q::from_euler(rot.0, rot.1, rot.2);
        b.v = vec3(a, "velocity")?.unwrap_or(V::ZERO);
        b.w = vec3(a, "spin")?.unwrap_or(V::ZERO);
        b.friction = f(a, "friction").unwrap_or(0.5);
        b.restitution = f(a, "restitution").unwrap_or(0.3);
        b.last_v = b.v;
        let b2 = b.clone();
        state_mut(w)?.bodies.push(b);
        if let Some(t) = w.get_mut::<Things>() {
            write_thing(t, &b2);
        }
        Ok(json!(id))
    });

    w.register_command("joint", |w, a| {
        let kind = match a.get("kind").and_then(Value::as_str).unwrap_or("ball") {
            "ball" => JointKind::Ball,
            "distance" | "rod" => JointKind::Distance,
            "rope" => JointKind::Rope,
            "spring" => JointKind::Spring,
            other => return Err(format!("joint kind must be ball, distance, rope or spring, not \"{other}\"")),
        };
        let ia = body_id(w, a, "a")?;
        let ib = if a.get("b").is_some_and(|v| !v.is_null()) {
            Some(body_id(w, a, "b")?)
        } else {
            None
        };
        let at = vec3(a, "at")?.ok_or("needs 'at', the world point where the first body is held, e.g. at = {x = 0, y = 0, z = 2}")?;
        let to = vec3(a, "to")?.unwrap_or(at);
        let s = state_mut(w)?;
        let la = s.bodies[ia].q.inv_rotate(at - s.bodies[ia].x);
        let lb = match ib {
            Some(b) => s.bodies[b].q.inv_rotate(to - s.bodies[b].x),
            None => to,
        };
        let length = f(a, "length").unwrap_or((at - to).len());
        let stiffness = f(a, "stiffness").unwrap_or(100.0);
        if kind == JointKind::Spring && stiffness <= 0.0 {
            return Err("stiffness must be above zero".into());
        }
        s.joints.push(Joint {
            kind,
            a: ia,
            b: ib,
            la,
            lb,
            length,
            stiffness,
        });
        Ok(json!(s.joints.len() - 1))
    });

    w.register_command("push", |w, a| {
        let i = body_id(w, a, "id")?;
        let imp = vec3(a, "impulse")?.ok_or("needs 'impulse', a velocity-changing push in kg m/s, e.g. impulse = {x = 5}")?;
        let s = state_mut(w)?;
        let b = &mut s.bodies[i];
        if !b.fixed {
            b.v = b.v + imp * b.invm;
            b.last_v = b.last_v + imp * b.invm;
            let v = b.v;
            let id = b.thing;
            if let Some(t) = w.get_mut::<Things>() {
                if let Some(th) = t.things.get_mut(&id) {
                    th.props.insert("vx".into(), num(v.0));
                    th.props.insert("vy".into(), num(v.1));
                    th.props.insert("vz".into(), num(v.2));
                }
            }
        }
        Ok(json!(true))
    });

    w.register_command("body_info", |w, a| {
        let i = body_id(w, a, "id")?;
        let b = &w.get::<Bodies>().unwrap().bodies[i];
        Ok(json!({"id": b.thing, "at": [b.x.0, b.x.1, b.x.2], "velocity": [b.v.0, b.v.1, b.v.2], "spin": [b.w.0, b.w.1, b.w.2], "mass": b.mass, "static": b.fixed, "kinetic_j": b.kinetic()}))
    });
}

#[cfg(test)]
mod tests;
