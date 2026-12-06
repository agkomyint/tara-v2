//! Thinking on NVIDIA's API. Nemotron 3 and 3.5 do not read `reasoning_effort`: their documented switch is
//! `chat_template_kwargs` (`enable_thinking`, on by default; `medium_effort` thinks with far fewer tokens).
//! Sources, read 2026-12: docs.api.nvidia.com (Nemotron 3 Ultra) and the Hugging Face cards of Nemotron 3.5 Super VL
//! ("off, on (medium), and on") and Lightning ("thinking enabled (the default), and thinking disabled").
use serde_json::{Value, json};

pub const PROVIDER: &str = "nvidia";

/// The levels a Nemotron model on NVIDIA's API takes; empty for anything else.
pub fn efforts(upstream_model: &str) -> &'static [&'static str] {
    if !upstream_model.starts_with("nvidia/nemotron-3") {
        &[]
    } else if has_medium(upstream_model) {
        &["none", "medium", "high"]
    } else {
        &["none", "high"]
    }
}

/// Lightning has only on and off; Ultra and Super VL also take `medium_effort`.
fn has_medium(upstream_model: &str) -> bool {
    !upstream_model.contains("lightning")
}

/// Turns `reasoning_effort` into Nemotron's switch and removes the field the model does not read. A level the
/// model lacks goes to the nearest it has: low and minimal to medium (or on), xhigh and max to on.
pub fn add_reasoning(body: &mut Value, upstream_model: &str) {
    if efforts(upstream_model).is_empty() {
        return;
    }
    let Some(effort) = body.as_object_mut().and_then(|object| object.remove("reasoning_effort")) else {
        return;
    };
    let kwargs = match effort.as_str() {
        Some("none") => json!({"enable_thinking": false}),
        Some("minimal" | "low" | "medium") if has_medium(upstream_model) => json!({"enable_thinking": true, "medium_effort": true}),
        _ => json!({"enable_thinking": true}),
    };
    body["chat_template_kwargs"] = kwargs;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sent(model: &str, effort: Option<&str>) -> Value {
        let mut body = json!({"model": model, "messages": []});
        if let Some(effort) = effort {
            body["reasoning_effort"] = json!(effort);
        }
        add_reasoning(&mut body, model);
        body
    }

    #[test]
    fn nemotron_gets_its_own_switch_and_never_reasoning_effort() {
        let ultra = "nvidia/nemotron-3-ultra-550b-a55b";
        let lightning = "nvidia/nemotron-3.5-lightning-30b-a3b";
        assert_eq!(sent(ultra, Some("none"))["chat_template_kwargs"], json!({"enable_thinking": false}));
        assert_eq!(
            sent(ultra, Some("medium"))["chat_template_kwargs"],
            json!({"enable_thinking": true, "medium_effort": true})
        );
        assert_eq!(sent(ultra, Some("high"))["chat_template_kwargs"], json!({"enable_thinking": true}));
        assert_eq!(sent(lightning, Some("medium"))["chat_template_kwargs"], json!({"enable_thinking": true}));
        assert!(sent(ultra, Some("high")).get("reasoning_effort").is_none());
        // Auto sends nothing, so the model's default (thinking on) holds.
        assert!(sent(ultra, None).get("chat_template_kwargs").is_none());
        // Other models are left as they were.
        assert_eq!(sent("meta/llama-3.3-70b-instruct", Some("high"))["reasoning_effort"], "high");
    }

    #[test]
    fn every_offered_level_changes_the_request() {
        for model in [
            "nvidia/nemotron-3-ultra-550b-a55b",
            "nvidia/nemotron-3.5-super-vl-120b-a12b",
            "nvidia/nemotron-3.5-lightning-30b-a3b",
        ] {
            let shapes: Vec<Value> = efforts(model)
                .iter()
                .map(|effort| sent(model, Some(effort))["chat_template_kwargs"].clone())
                .collect();
            for (i, shape) in shapes.iter().enumerate() {
                assert!(shape.is_object(), "{model}");
                assert!(!shapes[..i].contains(shape), "{model}: two levels send the same thing");
            }
        }
    }
}
