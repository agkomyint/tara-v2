//! Taralab look and feel: the warm dark theme and small vector icons drawn with the painter
//! (egui's default fonts have no icon glyphs, and shapes stay sharp at every scale).

use eframe::egui::{self, Color32, Pos2, Rect, Response, Sense, Stroke, Ui, Vec2};

pub const BG: Color32 = Color32::from_rgb(0x17, 0x11, 0x0F);
pub const CARD: Color32 = Color32::from_rgb(0x24, 0x1A, 0x16);
pub const RAISED: Color32 = Color32::from_rgb(0x2A, 0x1F, 0x1A);
pub const BORDER: Color32 = Color32::from_rgb(0x46, 0x36, 0x2D);
pub const INPUT: Color32 = Color32::from_rgb(0x6A, 0x56, 0x48);
pub const FG: Color32 = Color32::from_rgb(0xF4, 0xEA, 0xE0);
pub const MUTED: Color32 = Color32::from_rgb(0xB5, 0xA3, 0x94);
pub const DIM: Color32 = Color32::from_rgb(0xA3, 0x92, 0x82);
pub const ACCENT: Color32 = Color32::from_rgb(0xF0, 0xA2, 0x72);
pub const BAD: Color32 = Color32::from_rgb(0xF2, 0x7B, 0x7B);
pub const GOOD: Color32 = Color32::from_rgb(0x9B, 0xD1, 0xA8);

/// Set colours, spacing and rounding once at start-up.
pub fn apply(ctx: &egui::Context) {
    let mut v = egui::Visuals::dark();
    v.panel_fill = BG;
    v.window_fill = CARD;
    v.extreme_bg_color = Color32::from_rgb(0x10, 0x0B, 0x09);
    v.faint_bg_color = CARD;
    v.override_text_color = Some(FG);
    v.hyperlink_color = ACCENT;
    v.selection.bg_fill = Color32::from_rgba_unmultiplied(0xF0, 0xA2, 0x72, 70);
    v.selection.stroke = Stroke::new(1.0, ACCENT);
    v.window_stroke = Stroke::new(1.0, BORDER);
    let r = egui::CornerRadius::same(6);
    for w in [
        &mut v.widgets.noninteractive,
        &mut v.widgets.inactive,
        &mut v.widgets.hovered,
        &mut v.widgets.active,
        &mut v.widgets.open,
    ] {
        w.corner_radius = r;
    }
    v.widgets.noninteractive.bg_stroke = Stroke::new(1.0, BORDER);
    v.widgets.noninteractive.fg_stroke = Stroke::new(1.0, FG);
    v.widgets.inactive.bg_fill = RAISED;
    v.widgets.inactive.weak_bg_fill = RAISED;
    v.widgets.inactive.bg_stroke = Stroke::new(1.0, BORDER);
    v.widgets.inactive.fg_stroke = Stroke::new(1.0, FG);
    v.widgets.hovered.bg_fill = Color32::from_rgb(0x35, 0x28, 0x21);
    v.widgets.hovered.weak_bg_fill = Color32::from_rgb(0x35, 0x28, 0x21);
    v.widgets.hovered.bg_stroke = Stroke::new(1.0, INPUT);
    v.widgets.hovered.fg_stroke = Stroke::new(1.0, FG);
    v.widgets.active.bg_fill = Color32::from_rgb(0x44, 0x32, 0x28);
    v.widgets.active.weak_bg_fill = Color32::from_rgb(0x44, 0x32, 0x28);
    v.widgets.active.bg_stroke = Stroke::new(1.0, ACCENT);
    v.widgets.active.fg_stroke = Stroke::new(1.0, FG);
    ctx.set_visuals(v);
    ctx.global_style_mut(|s| {
        s.spacing.item_spacing = Vec2::new(8.0, 6.0);
        s.spacing.button_padding = Vec2::new(8.0, 4.0);
        s.spacing.interact_size.y = 26.0;
        s.interaction.tooltip_delay = 0.35;
    });
}

#[derive(Clone, Copy, PartialEq)]
pub enum Icon {
    Back,
    Play,
    Pause,
    Step,
    Restart,
    Save,
    PanelLeft,
    PanelRight,
    PanelBottom,
    Help,
    Reset,
    Warn,
    Universe,
    Chart,
    Things,
    Rules,
    Check,
    Flask,
    Book,
    Sliders,
    Eye,
    Cursor,
    Terminal,
    User,
    Sparkle,
}

/// Draw one icon inside `r` (a square).
pub fn paint(p: &egui::Painter, icon: Icon, r: Rect, c: Color32) {
    let m = r.center();
    let s = r.width().min(r.height()) * 0.5;
    let st = Stroke::new(1.6, c);
    let pt = |x: f32, y: f32| Pos2::new(m.x + x * s, m.y + y * s);
    let tri = |a: Pos2, b: Pos2, d: Pos2| {
        p.add(egui::Shape::convex_polygon(vec![a, b, d], c, Stroke::NONE));
    };
    match icon {
        Icon::Back => {
            p.line_segment([pt(0.5, -0.6), pt(-0.3, 0.0)], st);
            p.line_segment([pt(-0.3, 0.0), pt(0.5, 0.6)], st);
        }
        Icon::Play => tri(pt(-0.4, -0.6), pt(-0.4, 0.6), pt(0.6, 0.0)),
        Icon::Pause => {
            p.rect_filled(Rect::from_min_max(pt(-0.5, -0.6), pt(-0.12, 0.6)), 1.0, c);
            p.rect_filled(Rect::from_min_max(pt(0.12, -0.6), pt(0.5, 0.6)), 1.0, c);
        }
        Icon::Step => {
            tri(pt(-0.6, -0.55), pt(-0.6, 0.55), pt(0.25, 0.0));
            p.rect_filled(Rect::from_min_max(pt(0.35, -0.55), pt(0.6, 0.55)), 1.0, c);
        }
        Icon::Restart => {
            p.circle_stroke(m, s * 0.55, st);
            tri(pt(0.1, -1.0), pt(0.1, -0.2), pt(0.75, -0.6));
        }
        Icon::Save => {
            p.rect_stroke(Rect::from_min_max(pt(-0.65, -0.65), pt(0.65, 0.65)), 2.0, st, egui::StrokeKind::Inside);
            p.rect_stroke(Rect::from_min_max(pt(-0.3, -0.65), pt(0.3, -0.2)), 0.0, st, egui::StrokeKind::Inside);
            p.rect_stroke(Rect::from_min_max(pt(-0.35, 0.1), pt(0.35, 0.65)), 0.0, st, egui::StrokeKind::Inside);
        }
        Icon::PanelLeft | Icon::PanelRight | Icon::PanelBottom => {
            let outer = Rect::from_min_max(pt(-0.8, -0.65), pt(0.8, 0.65));
            p.rect_stroke(outer, 2.0, st, egui::StrokeKind::Inside);
            let fill = match icon {
                Icon::PanelLeft => Rect::from_min_max(outer.min, Pos2::new(pt(-0.1, 0.0).x, outer.max.y)),
                Icon::PanelRight => Rect::from_min_max(Pos2::new(pt(0.1, 0.0).x, outer.min.y), outer.max),
                _ => Rect::from_min_max(Pos2::new(outer.min.x, pt(0.0, 0.0).y), outer.max),
            };
            p.rect_filled(fill.shrink(1.0), 1.0, c);
        }
        Icon::Help => {
            p.circle_stroke(m, s * 0.8, st);
            p.text(m, egui::Align2::CENTER_CENTER, "?", egui::FontId::proportional(s * 1.2), c);
        }
        Icon::Reset => {
            p.circle_stroke(m, s * 0.7, st);
            p.line_segment([pt(-1.0, 0.0), pt(-0.45, 0.0)], st);
            p.line_segment([pt(0.45, 0.0), pt(1.0, 0.0)], st);
            p.line_segment([pt(0.0, -1.0), pt(0.0, -0.45)], st);
            p.line_segment([pt(0.0, 0.45), pt(0.0, 1.0)], st);
        }
        Icon::Universe => {
            // a cube
            p.add(egui::Shape::closed_line(
                vec![
                    pt(0.0, -0.85),
                    pt(0.75, -0.42),
                    pt(0.75, 0.42),
                    pt(0.0, 0.85),
                    pt(-0.75, 0.42),
                    pt(-0.75, -0.42),
                ],
                st,
            ));
            p.line_segment([pt(0.0, 0.0), pt(0.0, 0.85)], st);
            p.line_segment([pt(0.0, 0.0), pt(-0.75, -0.42)], st);
            p.line_segment([pt(0.0, 0.0), pt(0.75, -0.42)], st);
        }
        Icon::Chart => {
            p.line_segment([pt(-0.8, -0.7), pt(-0.8, 0.7)], st);
            p.line_segment([pt(-0.8, 0.7), pt(0.85, 0.7)], st);
            p.add(egui::Shape::line(vec![pt(-0.6, 0.3), pt(-0.15, -0.1), pt(0.2, 0.15), pt(0.7, -0.55)], st));
        }
        Icon::Things => {
            for (x, y) in [(-0.8, -0.8), (0.1, -0.8), (-0.8, 0.1), (0.1, 0.1)] {
                p.rect_stroke(Rect::from_min_max(pt(x, y), pt(x + 0.7, y + 0.7)), 1.5, st, egui::StrokeKind::Inside);
            }
        }
        Icon::Rules => {
            p.text(m, egui::Align2::CENTER_CENTER, "fx", egui::FontId::monospace(s * 1.35), c);
        }
        Icon::Check => {
            p.add(egui::Shape::line(vec![pt(-0.7, 0.05), pt(-0.2, 0.55), pt(0.75, -0.55)], Stroke::new(2.0, c)));
        }
        Icon::Flask => {
            p.line_segment([pt(-0.25, -0.8), pt(-0.25, -0.2)], st);
            p.line_segment([pt(0.25, -0.8), pt(0.25, -0.2)], st);
            p.add(egui::Shape::line(vec![pt(-0.25, -0.2), pt(-0.8, 0.7), pt(0.8, 0.7), pt(0.25, -0.2)], st));
            p.line_segment([pt(-0.4, -0.8), pt(0.4, -0.8)], st);
        }
        Icon::Book => {
            p.rect_stroke(Rect::from_min_max(pt(-0.7, -0.75), pt(0.7, 0.75)), 2.0, st, egui::StrokeKind::Inside);
            p.line_segment([pt(-0.3, -0.75), pt(-0.3, 0.75)], st);
            p.line_segment([pt(0.0, -0.3), pt(0.4, -0.3)], st);
            p.line_segment([pt(0.0, 0.05), pt(0.4, 0.05)], st);
        }
        Icon::Sliders => {
            for (y, x) in [(-0.55, -0.3), (0.0, 0.35), (0.55, -0.1)] {
                p.line_segment([pt(-0.8, y), pt(0.8, y)], st);
                p.circle_filled(pt(x, y), 2.6, c);
            }
        }
        Icon::Eye => {
            p.add(egui::Shape::closed_line(
                vec![
                    pt(-0.9, 0.0),
                    pt(-0.45, -0.4),
                    pt(0.0, -0.55),
                    pt(0.45, -0.4),
                    pt(0.9, 0.0),
                    pt(0.45, 0.4),
                    pt(0.0, 0.55),
                    pt(-0.45, 0.4),
                ],
                st,
            ));
            p.circle_filled(m, s * 0.22, c);
        }
        Icon::Cursor => {
            p.add(egui::Shape::convex_polygon(
                vec![
                    pt(-0.5, -0.8),
                    pt(-0.5, 0.6),
                    pt(-0.15, 0.25),
                    pt(0.2, 0.85),
                    pt(0.45, 0.72),
                    pt(0.1, 0.12),
                    pt(0.6, 0.1),
                ],
                c,
                Stroke::NONE,
            ));
        }
        Icon::Terminal => {
            p.rect_stroke(Rect::from_min_max(pt(-0.85, -0.7), pt(0.85, 0.7)), 2.0, st, egui::StrokeKind::Inside);
            p.add(egui::Shape::line(vec![pt(-0.5, -0.25), pt(-0.15, 0.0), pt(-0.5, 0.25)], st));
            p.line_segment([pt(0.0, 0.3), pt(0.45, 0.3)], st);
        }
        Icon::Sparkle => {
            p.add(egui::Shape::closed_line(
                vec![
                    pt(0.0, -0.9),
                    pt(0.2, -0.2),
                    pt(0.9, 0.0),
                    pt(0.2, 0.2),
                    pt(0.0, 0.9),
                    pt(-0.2, 0.2),
                    pt(-0.9, 0.0),
                    pt(-0.2, -0.2),
                ],
                st,
            ));
        }
        Icon::User => {
            p.circle_stroke(pt(0.0, -0.35), s * 0.3, st);
            p.add(egui::Shape::line(
                vec![pt(-0.75, 0.8), pt(-0.6, 0.35), pt(-0.2, 0.15), pt(0.2, 0.15), pt(0.6, 0.35), pt(0.75, 0.8)],
                st,
            ));
        }
        Icon::Warn => {
            p.add(egui::Shape::closed_line(vec![pt(0.0, -0.8), pt(0.85, 0.7), pt(-0.85, 0.7)], st));
            p.line_segment([pt(0.0, -0.25), pt(0.0, 0.2)], st);
            p.circle_filled(pt(0.0, 0.45), 1.1, c);
        }
    }
}

/// A square icon button. `on` marks a toggle that is switched on. The tooltip teaches what it does
/// (and its shortcut), so nothing in the toolbar is a mystery.
pub fn icon_button(ui: &mut Ui, icon: Icon, tip: &str, on: bool) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(28.0), Sense::click());
    if ui.is_rect_visible(rect) {
        let bg = if on {
            Color32::from_rgba_unmultiplied(0xF0, 0xA2, 0x72, 40)
        } else if resp.is_pointer_button_down_on() {
            Color32::from_rgb(0x44, 0x32, 0x28)
        } else if resp.hovered() {
            Color32::from_rgb(0x35, 0x28, 0x21)
        } else {
            Color32::TRANSPARENT
        };
        ui.painter().rect_filled(rect, 6.0, bg);
        if resp.has_focus() {
            ui.painter().rect_stroke(rect, 6.0, Stroke::new(1.5, ACCENT), egui::StrokeKind::Inside);
        }
        let c = if on || resp.hovered() { ACCENT } else { MUTED };
        paint(ui.painter(), icon, rect.shrink(5.0), c);
    }
    resp.on_hover_text(tip)
}

/// A button with an icon and a label (for the main actions).
pub fn icon_label_button(ui: &mut Ui, icon: Icon, label: &str, tip: &str, primary: bool) -> Response {
    let font = egui::FontId::proportional(13.5);
    let galley = ui.painter().layout_no_wrap(label.to_string(), font, if primary { BG } else { FG });
    let size = Vec2::new(26.0 + galley.size().x + 10.0, 28.0);
    let (rect, resp) = ui.allocate_exact_size(size, Sense::click());
    if ui.is_rect_visible(rect) {
        let bg = match (primary, resp.hovered()) {
            (true, true) => Color32::from_rgb(0xF6, 0xB4, 0x8C),
            (true, false) => ACCENT,
            (false, true) => Color32::from_rgb(0x35, 0x28, 0x21),
            (false, false) => RAISED,
        };
        ui.painter().rect_filled(rect, 6.0, bg);
        if !primary {
            ui.painter().rect_stroke(rect, 6.0, Stroke::new(1.0, BORDER), egui::StrokeKind::Inside);
        }
        let ic = if primary { BG } else { ACCENT };
        paint(
            ui.painter(),
            icon,
            Rect::from_min_size(Pos2::new(rect.left() + 6.0, rect.center().y - 7.0), Vec2::splat(14.0)),
            ic,
        );
        ui.painter()
            .galley(Pos2::new(rect.left() + 24.0, rect.center().y - galley.size().y / 2.0), galley, FG);
    }
    resp.on_hover_text(tip)
}

/// A small heading for a panel section, with a one-line explanation shown beneath it.
pub fn section(ui: &mut Ui, title: &str, hint: &str) {
    ui.add_space(4.0);
    ui.label(egui::RichText::new(title).strong().color(FG));
    if !hint.is_empty() {
        ui.label(egui::RichText::new(hint).small().color(DIM));
    }
    ui.add_space(2.0);
}

/// An empty-state message that teaches the next step.
pub fn empty_hint(ui: &mut Ui, title: &str, body: &str) {
    ui.vertical_centered(|ui| {
        ui.add_space(18.0);
        ui.label(egui::RichText::new(title).strong().color(MUTED));
        ui.label(egui::RichText::new(body).small().color(DIM));
        ui.add_space(12.0);
    });
}

/// A tab: icon + label, highlighted when selected. Returns true when clicked.
pub fn tab<T: PartialEq + Copy>(ui: &mut Ui, cur: &mut T, value: T, icon: Icon, label: &str, tip: &str) {
    let on = *cur == value;
    let galley = ui
        .painter()
        .layout_no_wrap(label.to_string(), egui::FontId::proportional(13.5), if on { FG } else { MUTED });
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(30.0 + galley.size().x, 28.0), Sense::click());
    if ui.is_rect_visible(rect) {
        let bg = if on {
            Color32::from_rgba_unmultiplied(0xF0, 0xA2, 0x72, 36)
        } else if resp.hovered() {
            Color32::from_rgb(0x2E, 0x22, 0x1C)
        } else {
            Color32::TRANSPARENT
        };
        ui.painter().rect_filled(rect, 6.0, bg);
        if on {
            ui.painter().line_segment(
                [rect.left_bottom() + Vec2::new(6.0, -1.0), rect.right_bottom() + Vec2::new(-6.0, -1.0)],
                Stroke::new(2.0, ACCENT),
            );
        }
        paint(
            ui.painter(),
            icon,
            Rect::from_min_size(Pos2::new(rect.left() + 7.0, rect.center().y - 7.0), Vec2::splat(14.0)),
            if on { ACCENT } else { MUTED },
        );
        ui.painter()
            .galley(Pos2::new(rect.left() + 26.0, rect.center().y - galley.size().y / 2.0), galley, FG);
    }
    if resp.on_hover_text(tip).clicked() {
        *cur = value;
    }
}

/// A clickable card: an icon tile, a title and a short description (at most three lines).
pub fn card(ui: &mut Ui, width: f32, icon: Icon, title: &str, about: &str, selected: bool) -> Response {
    let pad = 14.0;
    let text_w = width - 2.0 * pad;
    let title_g = ui.painter().layout(title.to_string(), egui::FontId::proportional(15.5), FG, text_w - 40.0);
    let mut job = egui::text::LayoutJob::simple(about.to_string(), egui::FontId::proportional(12.5), DIM, text_w);
    job.wrap.max_rows = 3;
    job.wrap.break_anywhere = false;
    let about_g = ui.painter().layout_job(job);
    let height = pad * 2.0 + 36.0 + 10.0 + about_g.size().y.max(48.0);
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(width, height), Sense::click());
    if ui.is_rect_visible(rect) {
        let hot = resp.hovered();
        let bg = if selected {
            Color32::from_rgb(0x30, 0x22, 0x1B)
        } else if hot {
            Color32::from_rgb(0x2C, 0x20, 0x1A)
        } else {
            CARD
        };
        let stroke = if selected {
            Stroke::new(1.5, ACCENT)
        } else if hot {
            Stroke::new(1.0, INPUT)
        } else {
            Stroke::new(1.0, BORDER)
        };
        ui.painter().rect_filled(rect, 10.0, bg);
        ui.painter().rect_stroke(rect, 10.0, stroke, egui::StrokeKind::Inside);
        let tile = Rect::from_min_size(rect.min + Vec2::splat(pad), Vec2::splat(32.0));
        ui.painter().rect_filled(tile, 8.0, Color32::from_rgba_unmultiplied(0xF0, 0xA2, 0x72, 34));
        paint(ui.painter(), icon, tile.shrink(7.0), ACCENT);
        let ty = tile.center().y - title_g.size().y / 2.0;
        ui.painter().galley(Pos2::new(tile.right() + 10.0, ty), title_g, FG);
        ui.painter().galley(Pos2::new(rect.left() + pad, tile.bottom() + 10.0), about_g, DIM);
    }
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    resp
}
