//! The person's own computer. When the app that sends a message says which folder Tara may work in (the CLI does),
//! the reply is offered these tools. The core never runs them: each call waits like a question until that app runs it
//! in that folder, under the person's own rules for what needs their yes, and sends back what came of it.
use serde_json::{Value, json};

/// Every tool here starts with this.
const PREFIX: &str = "local_";
const MAX_NAME: usize = 80;
/// What one call may send back.
pub const MAX_RESULT_CHARS: usize = 200_000;

pub fn is_device(name: &str) -> bool {
    name.starts_with(PREFIX) && NAMES.contains(&name)
}

const NAMES: [&str; 6] = [
    "local_list_files",
    "local_read_file",
    "local_write_file",
    "local_edit_file",
    "local_search",
    "local_run",
];

/// What the sending app says about the computer, checked and kept to what is needed.
pub fn checked(device: &Value) -> Result<Value, &'static str> {
    let name = device["folder"].as_str().map(str::trim).unwrap_or("");
    if name.is_empty() || name.chars().count() > MAX_NAME || name.chars().any(char::is_control) {
        return Err("device.folder is the folder's name, 1 to 80 characters");
    }
    let os = device["os"].as_str().unwrap_or("");
    if !["windows", "macos", "linux"].contains(&os) {
        return Err("device.os is windows, macos or linux");
    }
    let shell = device["shell"].as_str().unwrap_or("");
    if !["bash", "zsh", "sh", "powershell", "cmd"].contains(&shell) {
        return Err("device.shell is bash, zsh, sh, powershell or cmd");
    }
    Ok(json!({"folder": name, "os": os, "shell": shell}))
}

fn tool(name: &str, description: String, properties: Value, required: &[&str]) -> Value {
    json!({"type": "function", "function": {"name": name, "description": description,
        "parameters": {"type": "object", "properties": properties, "required": required, "additionalProperties": false}}})
}

/// The tools for one computer.
pub fn tools(device: &Value) -> Vec<Value> {
    let folder = device["folder"].as_str().unwrap_or("the folder");
    let os = device["os"].as_str().unwrap_or("");
    let shell = device["shell"].as_str().unwrap_or("");
    let path = json!({"type": "string", "description": "Relative to the project folder. Paths outside it are refused."});
    let on = format!("on the person's own computer ({os}), in their project folder \"{folder}\"");
    vec![
        tool(
            "local_list_files",
            format!("List the files {on}, without .git, node_modules and other build folders. Start here to learn the project."),
            json!({"folder": path}),
            &[],
        ),
        tool("local_read_file", format!("Read a text file {on}."), json!({"path": path}), &["path"]),
        tool(
            "local_write_file",
            format!("Write a whole text file {on}, making or replacing it. Prefer local_edit_file for changes."),
            json!({"path": path, "content": {"type": "string"}}),
            &["path", "content"],
        ),
        tool(
            "local_edit_file",
            format!(
                "Change part of a text file {on}: oldText is replaced by newText. oldText must be found exactly once, so include enough lines around it; read the file first."
            ),
            json!({"path": path, "oldText": {"type": "string", "minLength": 1}, "newText": {"type": "string"}}),
            &["path", "oldText", "newText"],
        ),
        tool(
            "local_search",
            format!("Find lines matching a regular expression in the files {on}, with file and line number."),
            json!({"pattern": {"type": "string", "minLength": 1}, "folder": path, "glob": {"type": "string", "description": "Only files whose names match, such as *.ts"}}),
            &["pattern"],
        ),
        tool(
            "local_run",
            format!(
                "Run a command {on}, in {shell}, and get its output. It waits up to `seconds` (at most 600). Use it to build, test and run the project. Do not start servers that never end: they are stopped when the time is up."
            ),
            json!({"command": {"type": "string", "minLength": 1}, "seconds": {"type": "integer", "minimum": 1, "maximum": 600}}),
            &["command"],
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_these_names_are_device_tools() {
        assert!(is_device("local_run"));
        assert!(!is_device("local_anything"));
        assert!(!is_device("run_command"));
        for tool in tools(&json!({"folder": "app", "os": "linux", "shell": "bash"})) {
            assert!(is_device(tool["function"]["name"].as_str().unwrap()));
        }
    }

    #[test]
    fn a_device_is_checked() {
        assert!(checked(&json!({"folder": "app", "os": "linux", "shell": "bash"})).is_ok());
        assert!(checked(&json!({"folder": "", "os": "linux", "shell": "bash"})).is_err());
        assert!(checked(&json!({"folder": "a\nb", "os": "linux", "shell": "bash"})).is_err());
        assert!(checked(&json!({"folder": "app", "os": "beos", "shell": "bash"})).is_err());
        assert_eq!(
            checked(&json!({"folder": " app ", "os": "macos", "shell": "zsh", "extra": 1})).unwrap(),
            json!({"folder": "app", "os": "macos", "shell": "zsh"})
        );
    }
}
