//! "Sign in with Tara": optional. Offline Taralab works fully; signing in only adds the online extras (AI help, credit).
//! All network work runs on a background thread, so the window never waits on it.

use crate::ui::{self, Icon};
use eframe::egui;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use taralab_auth::{Balance, Client, DeviceLogin, Me, Poll};

#[derive(Clone)]
pub enum State {
    SignedOut,
    /// Waiting for the person to approve the code in the browser.
    Waiting(DeviceLogin),
    SignedIn {
        me: Me,
        balance: Option<Balance>,
    },
    Failed(String),
}

pub struct Account {
    state: Arc<Mutex<State>>,
    cancel: Arc<Mutex<u64>>,
    client: Arc<Client>,
}

static ACCOUNT: OnceLock<Account> = OnceLock::new();

/// The one account of this app.
pub fn get() -> &'static Account {
    ACCOUNT.get_or_init(|| Account {
        state: Arc::new(Mutex::new(State::SignedOut)),
        cancel: Arc::new(Mutex::new(0)),
        client: Arc::new(Client::new(&taralab_auth::default_base())),
    })
}

impl Account {
    pub fn state(&self) -> State {
        self.state.lock().unwrap().clone()
    }
    fn set(&self, s: State, ctx: &egui::Context) {
        *self.state.lock().unwrap() = s;
        ctx.request_repaint();
    }

    /// Picks up a saved sign-in at start. A dead token is forgotten quietly; being offline keeps it.
    pub fn restore(&self, ctx: &egui::Context) {
        let Some(token) = taralab_auth::load_token() else { return };
        let (state, client, ctx) = (self.state.clone(), self.client.clone(), ctx.clone());
        std::thread::spawn(move || {
            match client.me(&token).and_then(|m| client.core_token(&token).map(|j| (m, j))) {
                Ok((me, j)) => {
                    let balance = client.balance(&j).ok();
                    *state.lock().unwrap() = State::SignedIn { me, balance };
                }
                Err(taralab_auth::Error::Refused(401, _)) => taralab_auth::forget_token(),
                Err(_) => {} // offline: stay signed out for now, the token is kept for next time
            }
            ctx.request_repaint();
        });
    }

    pub fn refresh_balance(&self, ctx: &egui::Context) {
        let (Some(token), State::SignedIn { .. }) = (taralab_auth::load_token(), self.state()) else {
            return;
        };
        let (state, client, ctx) = (self.state.clone(), self.client.clone(), ctx.clone());
        std::thread::spawn(move || {
            if let Ok(b) = client.core_token(&token).and_then(|j| client.balance(&j)) {
                if let State::SignedIn { balance, .. } = &mut *state.lock().unwrap() {
                    *balance = Some(b);
                }
                ctx.request_repaint();
            }
        });
    }

    /// Starts the device-code sign-in: shows a code, opens the browser, polls until approved, denied or expired.
    pub fn sign_in(&self, ctx: &egui::Context) {
        let generation = {
            let mut g = self.cancel.lock().unwrap();
            *g += 1;
            *g
        };
        let (state, cancel, client, ctx) = (self.state.clone(), self.cancel.clone(), self.client.clone(), ctx.clone());
        std::thread::spawn(move || {
            let live = || *cancel.lock().unwrap() == generation;
            let say = |s: State| {
                if live() {
                    *state.lock().unwrap() = s;
                    ctx.request_repaint();
                }
            };
            let login = match client.start() {
                Ok(l) => l,
                Err(e) => return say(State::Failed(e.to_string())),
            };
            taralab_auth::open_browser(&login);
            say(State::Waiting(login.clone()));
            let until = Instant::now() + Duration::from_secs(login.expires_in.max(30));
            let mut wait = Duration::from_secs(login.interval.max(2));
            while live() && Instant::now() < until {
                std::thread::sleep(wait);
                if !live() {
                    return;
                }
                match client.poll(&login) {
                    Ok(Poll::Pending) => {}
                    Ok(Poll::SlowDown) => wait += Duration::from_secs(5),
                    Ok(Poll::Token(t)) => {
                        if let Err(e) = taralab_auth::save_token(&t) {
                            return say(State::Failed(e.to_string()));
                        }
                        return match client.me(&t).and_then(|m| client.core_token(&t).map(|j| (m, j))) {
                            Ok((me, j)) => {
                                let balance = client.balance(&j).ok();
                                say(State::SignedIn { me, balance });
                            }
                            Err(e) => say(State::Failed(e.to_string())),
                        };
                    }
                    Err(e) => return say(State::Failed(e.to_string())),
                }
            }
            say(State::Failed("The code expired. Try again.".into()));
        });
    }

    /// Stops waiting for a code, or forgets the sign-in on this computer.
    pub fn cancel_or_sign_out(&self, ctx: &egui::Context) {
        *self.cancel.lock().unwrap() += 1;
        taralab_auth::forget_token();
        self.set(State::SignedOut, ctx);
    }
}

/// The account chip for a top bar. Signed out it is a quiet button; waiting it shows the code; signed in it shows the
/// person and their credit.
pub fn chip(ui: &mut egui::Ui) {
    let acc = get();
    let ctx = ui.ctx().clone();
    match acc.state() {
        State::SignedOut | State::Failed(_) => {
            let failed = if let State::Failed(m) = acc.state() { Some(m) } else { None };
            if let Some(m) = &failed {
                ui.label(egui::RichText::new(m).small().color(ui::BAD));
            }
            if ui::icon_label_button(
                ui,
                Icon::User,
                "Sign in",
                "Optional. Sign in with Tara to use AI help and your credit. Everything else works offline without it.",
                false,
            )
            .clicked()
            {
                acc.sign_in(&ctx);
            }
        }
        State::Waiting(login) => {
            egui::Window::new("Sign in with Tara")
                .collapsible(false)
                .resizable(false)
                .anchor(egui::Align2::CENTER_CENTER, [0.0, 0.0])
                .show(&ctx, |ui| {
                    ui.label("Your browser should have opened. Check that it shows this code, then approve:");
                    ui.add_space(6.0);
                    ui.label(egui::RichText::new(&login.user_code).size(30.0).monospace().strong().color(ui::ACCENT));
                    ui.add_space(6.0);
                    ui.horizontal(|ui| {
                        if ui.small_button("Open the page again").clicked() {
                            taralab_auth::open_browser(&login);
                        }
                        if ui.small_button("Copy code").clicked() {
                            ui.ctx().copy_text(login.user_code.clone());
                        }
                        if ui.small_button("Cancel").clicked() {
                            acc.cancel_or_sign_out(&ctx);
                        }
                    });
                    ui.label(egui::RichText::new("Waiting for you to approve…").small().color(ui::DIM));
                });
            ui.add_enabled(false, egui::Button::new("Signing in…"));
        }
        State::SignedIn { me, balance } => {
            let label = match &balance {
                Some(b) => format!("{}  {}", me.name, b.dollars()),
                None => me.name.clone(),
            };
            ui.menu_button(label, |ui| {
                ui.label(egui::RichText::new(&me.email).small().color(ui::DIM));
                if let Some(b) = &balance {
                    ui.label(format!("Credit: {}", b.dollars()));
                }
                if ui.button("Refresh credit").clicked() {
                    acc.refresh_balance(&ctx);
                }
                if ui
                    .button("Sign out")
                    .on_hover_text("Forget this sign-in on this computer. Offline use is unaffected.")
                    .clicked()
                {
                    acc.cancel_or_sign_out(&ctx);
                    ui.close();
                }
            });
        }
    }
}
