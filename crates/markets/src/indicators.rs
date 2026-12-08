//! Indicators worked out from daily closes. CoinGecko serves prices, not indicators, so they are computed here and the
//! same numbers go to the screen and to Tara. They describe the past; nothing in them is a forecast or advice.
use serde_json::{Value, json};

type Series = Vec<Option<f64>>;

pub fn sma_series(values: &[f64], n: usize) -> Series {
    (0..values.len())
        .map(|at| (n > 0 && at + 1 >= n).then(|| values[at + 1 - n..=at].iter().sum::<f64>() / n as f64))
        .collect()
}

/// Exponential average, seeded with the plain average of the first `n` values.
pub fn ema_series(values: &[f64], n: usize) -> Series {
    let mut out: Series = vec![None; values.len()];
    if n == 0 || values.len() < n {
        return out;
    }
    let k = 2.0 / (n as f64 + 1.0);
    let mut last = values[..n].iter().sum::<f64>() / n as f64;
    out[n - 1] = Some(last);
    for at in n..values.len() {
        last = values[at] * k + last * (1.0 - k);
        out[at] = Some(last);
    }
    out
}

/// Wilder's relative strength index at every point after the first `n` changes.
pub fn rsi_series(values: &[f64], n: usize) -> Series {
    let mut out: Series = vec![None; values.len()];
    if n == 0 || values.len() <= n {
        return out;
    }
    let (mut gain, mut loss) = (0.0, 0.0);
    for at in 1..=n {
        let change = values[at] - values[at - 1];
        if change >= 0.0 { gain += change } else { loss -= change }
    }
    let (mut gain, mut loss) = (gain / n as f64, loss / n as f64);
    let strength = |gain: f64, loss: f64| {
        if gain + loss == 0.0 {
            50.0
        } else {
            100.0 - 100.0 / (1.0 + gain / loss.max(f64::MIN_POSITIVE))
        }
    };
    out[n] = Some(strength(gain, loss));
    for at in n + 1..values.len() {
        let change = values[at] - values[at - 1];
        gain = (gain * (n as f64 - 1.0) + change.max(0.0)) / n as f64;
        loss = (loss * (n as f64 - 1.0) + (-change).max(0.0)) / n as f64;
        out[at] = Some(strength(gain, loss));
    }
    out
}

/// MACD line, its signal line and the histogram between them.
pub fn macd_series(values: &[f64]) -> (Series, Series, Series) {
    let (fast, slow) = (ema_series(values, 12), ema_series(values, 26));
    let line: Series = fast.iter().zip(&slow).map(|(a, b)| Some((*a)? - (*b)?)).collect();
    let first = line.iter().position(Option::is_some).unwrap_or(line.len());
    let tail: Vec<f64> = line[first..].iter().flatten().copied().collect();
    let mut signal: Series = vec![None; line.len()];
    for (offset, value) in ema_series(&tail, 9).into_iter().enumerate() {
        signal[first + offset] = value;
    }
    let histogram = line.iter().zip(&signal).map(|(a, b)| Some((*a)? - (*b)?)).collect();
    (line, signal, histogram)
}

/// Bollinger bands: the average of `n` closes and `k` standard deviations either side.
pub fn bollinger_series(values: &[f64], n: usize, k: f64) -> (Series, Series, Series) {
    let middle = sma_series(values, n);
    let spread: Series = (0..values.len())
        .map(|at| {
            let mean = middle[at]?;
            let window = &values[at + 1 - n..=at];
            Some((window.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / n as f64).sqrt())
        })
        .collect();
    let band = |sign: f64| middle.iter().zip(&spread).map(|(m, s)| Some((*m)? + sign * k * (*s)?)).collect();
    (band(1.0), middle.clone(), band(-1.0))
}

fn last(series: &Series) -> Option<f64> {
    series.last().copied().flatten()
}

fn prior(series: &Series) -> Option<f64> {
    series.len().checked_sub(2).and_then(|at| series[at])
}

fn round(value: Option<f64>) -> Value {
    value.map_or(Value::Null, |v| json!((v * 1e6).round() / 1e6))
}

fn tail(times: &[f64], series: &Series, count: usize) -> Value {
    let from = series.len().saturating_sub(count);
    Value::Array((from..series.len()).map(|at| json!([times[at], round(series[at])])).collect())
}

/// Everything about one coin's daily closes: the latest value of each indicator, a few plain readings and the series
/// for the last `keep` days to draw. `points` are `[time ms, price]`.
pub fn analyze(points: &[(f64, f64)], keep: usize) -> Value {
    let times: Vec<f64> = points.iter().map(|point| point.0).collect();
    let closes: Vec<f64> = points.iter().map(|point| point.1).collect();
    let Some(&price) = closes.last() else { return Value::Null };
    let (sma20, sma50, sma200) = (sma_series(&closes, 20), sma_series(&closes, 50), sma_series(&closes, 200));
    let (ema12, ema26) = (ema_series(&closes, 12), ema_series(&closes, 26));
    let rsi = rsi_series(&closes, 14);
    let (macd, signal, histogram) = macd_series(&closes);
    let (upper, middle, lower) = bollinger_series(&closes, 20, 2.0);

    let mut readings: Vec<String> = Vec::new();
    if let Some(value) = last(&rsi) {
        readings.push(match value {
            v if v >= 70.0 => format!("RSI is {v:.0}: above 70, which is usually read as overbought."),
            v if v <= 30.0 => format!("RSI is {v:.0}: below 30, which is usually read as oversold."),
            v => format!("RSI is {v:.0}: between 30 and 70, no extreme."),
        });
    }
    if let (Some(fast), Some(slow)) = (last(&sma20), last(&sma50)) {
        readings.push(format!(
            "The 20-day average is {} the 50-day average.",
            if fast >= slow { "above" } else { "below" }
        ));
    }
    if let Some(slow) = last(&sma200) {
        readings.push(format!("Price is {} the 200-day average.", if price >= slow { "above" } else { "below" }));
    }
    match (last(&macd), last(&signal), prior(&macd), prior(&signal)) {
        (Some(m), Some(s), Some(pm), Some(ps)) if (pm - ps).signum() != (m - s).signum() => {
            readings.push(format!("MACD just crossed {} its signal line.", if m > s { "above" } else { "below" }));
        }
        (Some(m), Some(s), ..) => readings.push(format!("MACD is {} its signal line.", if m >= s { "above" } else { "below" })),
        _ => {}
    }
    if let (Some(high), Some(low)) = (last(&upper), last(&lower)) {
        if price >= high {
            readings.push("Price is at or above the upper Bollinger band.".into());
        } else if price <= low {
            readings.push("Price is at or below the lower Bollinger band.".into());
        } else {
            readings.push(format!(
                "Price sits {:.0}% of the way up the Bollinger bands.",
                (price - low) / (high - low) * 100.0
            ));
        }
    }

    json!({
        "price": price,
        "latest": {
            "sma20": round(last(&sma20)), "sma50": round(last(&sma50)), "sma200": round(last(&sma200)),
            "ema12": round(last(&ema12)), "ema26": round(last(&ema26)), "rsi14": round(last(&rsi)),
            "macd": round(last(&macd)), "macdSignal": round(last(&signal)), "macdHistogram": round(last(&histogram)),
            "bollingerUpper": round(last(&upper)), "bollingerMiddle": round(last(&middle)), "bollingerLower": round(last(&lower)),
        },
        "readings": readings,
        "series": {
            "sma20": tail(&times, &sma20, keep), "sma50": tail(&times, &sma50, keep), "ema12": tail(&times, &ema12, keep), "ema26": tail(&times, &ema26, keep),
            "rsi14": tail(&times, &rsi, keep), "macd": tail(&times, &macd, keep), "macdSignal": tail(&times, &signal, keep), "macdHistogram": tail(&times, &histogram, keep),
            "bollingerUpper": tail(&times, &upper, keep), "bollingerLower": tail(&times, &lower, keep),
        },
        "note": "Worked out from daily closes. They describe the past and are not a forecast or advice.",
    })
}

/// Days since 1970-01-01 of a calendar date, or None when it is not a real date.
pub fn days_from_civil(year: i64, month: i64, day: i64) -> Option<i64> {
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let longest = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => 28 + i64::from(leap),
        _ => return None,
    };
    if !(1..=longest).contains(&day) || !(1900..=2200).contains(&year) {
        return None;
    }
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    Some(era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468)
}

/// `2024-03-31` to (year, month, day) and unix seconds at midnight UTC.
pub fn parse_day(text: &str) -> Option<((i64, i64, i64), i64)> {
    let mut parts = text.trim().split('-');
    let (y, m, d) = (parts.next()?.parse().ok()?, parts.next()?.parse().ok()?, parts.next()?.parse().ok()?);
    if parts.next().is_some() {
        return None;
    }
    Some(((y, m, d), days_from_civil(y, m, d)? * 86_400))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn averages_start_when_they_have_enough() {
        let sma = sma_series(&[1.0, 2.0, 3.0, 4.0], 3);
        assert_eq!(sma, vec![None, None, Some(2.0), Some(3.0)]);
        let ema = ema_series(&[1.0, 2.0, 3.0, 4.0], 3);
        assert_eq!(ema[2], Some(2.0));
        assert_eq!(ema[3], Some(3.0));
    }

    #[test]
    fn rsi_is_100_for_a_steady_rise_and_0_for_a_steady_fall() {
        let up: Vec<f64> = (0..30).map(|n| 100.0 + n as f64).collect();
        let down: Vec<f64> = (0..30).map(|n| 100.0 - n as f64).collect();
        assert_eq!(last(&rsi_series(&up, 14)).unwrap().round(), 100.0);
        assert_eq!(last(&rsi_series(&down, 14)).unwrap().round(), 0.0);
        assert!(rsi_series(&up[..10], 14).iter().all(Option::is_none));
    }

    #[test]
    fn macd_needs_35_closes_and_bollinger_brackets_the_mean() {
        let values: Vec<f64> = (0..60).map(|n| 100.0 + (n as f64 * 0.5).sin() * 5.0 + n as f64 * 0.2).collect();
        let (line, signal, _) = macd_series(&values);
        assert!(line[24].is_none() && line[25].is_some());
        assert!(signal[32].is_none() && signal[33].is_some());
        let (upper, middle, lower) = bollinger_series(&values, 20, 2.0);
        let at = 40;
        assert!(upper[at].unwrap() > middle[at].unwrap() && middle[at].unwrap() > lower[at].unwrap());
    }

    #[test]
    fn the_analysis_names_what_it_sees() {
        let points: Vec<(f64, f64)> = (0..120).map(|n| (n as f64 * 86_400_000.0, 100.0 + n as f64)).collect();
        let found = analyze(&points, 30);
        assert_eq!(found["series"]["rsi14"].as_array().unwrap().len(), 30);
        assert!(
            found["readings"]
                .as_array()
                .unwrap()
                .iter()
                .any(|line| line.as_str().unwrap().contains("overbought"))
        );
        assert_eq!(analyze(&[], 30), Value::Null);
    }

    #[test]
    fn days_are_real_dates() {
        assert_eq!(parse_day("1970-01-02"), Some(((1970, 1, 2), 86_400)));
        assert_eq!(parse_day("2024-02-29").unwrap().1, 1_709_164_800);
        assert!(parse_day("2023-02-29").is_none());
        assert!(parse_day("2024-13-01").is_none());
        assert!(parse_day("tomorrow").is_none());
    }
}
