// Helpers for the attendance panel on the student dashboard.
// (Moved here from the old AttendancePage.jsx — behavior is unchanged.)

const TIME_FORMAT = { hour: '2-digit', minute: '2-digit', hour12: true }

export function formatLog(log) {
  const timeInStr  = log.timeIn?.toDate  ? log.timeIn.toDate().toLocaleTimeString('en-US', TIME_FORMAT)  : '—'
  const timeOutStr = log.timeOut?.toDate ? log.timeOut.toDate().toLocaleTimeString('en-US', TIME_FORMAT) : '—'
  const dateStr    = log.date
    ? new Date(log.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short' })
    : '—'
  return { date: dateStr, timeIn: timeInStr, timeOut: timeOutStr, duration: log.duration || '—' }
}

// ["2026-12", "2026-11", ...] newest first
export function getAvailableMonths(logs) {
  const months = [...new Set(logs.map(l => l.date?.slice(0, 7)).filter(Boolean))]
  return months.sort((a, b) => b.localeCompare(a))
}

export function monthLabel(ym) {
  const [year, month] = ym.split('-')
  return new Date(parseInt(year), parseInt(month) - 1, 1)
    .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}

// Adds up durations stored as "8h 03m"
export function sumMinutes(logs) {
  return logs
    .filter(l => l.duration && l.duration !== '—')
    .reduce((acc, l) => {
      const match = l.duration.match(/(\d+)h\s*(\d+)m/)
      if (!match) return acc
      return acc + parseInt(match[1]) * 60 + parseInt(match[2])
    }, 0)
}

// 500 minutes -> "8.33"
export function formatHours(totalMinutes) {
  return String(Number((totalMinutes / 60).toFixed(2)))
}

// Builds and downloads the Excel file (one sheet per month). Throws if the library can't load.
export async function downloadMyExcel(user, logs) {
  const XLSX     = await import(/* @vite-ignore */ 'https://cdn.sheetjs.com/xlsx-0.20.1/package/xlsx.mjs')
  const wb       = XLSX.utils.book_new()
  const shiftMap = { morning: 'Morning', mid: 'Mid', gy: 'GY' }

  const fmt = (ts) => ts?.toDate ? ts.toDate().toLocaleTimeString('en-US', TIME_FORMAT) : '—'

  // Group by month
  const byMonth = {}
  logs.forEach(r => {
    const month = r.date?.slice(0, 7)
    if (!month) return
    if (!byMonth[month]) byMonth[month] = []
    byMonth[month].push(r)
  })

  Object.keys(byMonth).sort().forEach(month => {
    const [year, mon] = month.split('-')
    const sheetName   = new Date(parseInt(year), parseInt(mon) - 1, 1)
      .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

    const rows = byMonth[month].map(r => ({
      'Date':      r.date || '—',
      'Shift':     shiftMap[r.shift] || r.shift || '—',
      'Time In':   fmt(r.timeIn),
      'Time Out':  fmt(r.timeOut),
      'Duration':  r.duration || '—',
      'Status':    !r.timeOut ? 'No Time Out' : r.status === 'late' ? 'Late' : 'Complete',
    }))

    const ws = XLSX.utils.json_to_sheet([])
    XLSX.utils.sheet_add_aoa(ws, [
      [`Attendance Report — ${user.name}`],
      [`${user.email}  |  Shift: ${shiftMap[user.shift] || user.shift}  |  ${sheetName}`],
      [],
    ], { origin: 'A1' })
    XLSX.utils.sheet_add_json(ws, rows, { origin: 'A4' })

    // Summary
    const lastRow = 4 + rows.length + 1
    XLSX.utils.sheet_add_aoa(ws, [
      [],
      [`Total: ${rows.length} days`, '', `Late: ${rows.filter(r => r['Status'] === 'Late').length}`, '', `Missing Time Out: ${rows.filter(r => r['Status'] === 'No Time Out').length}`],
    ], { origin: `A${lastRow}` })

    ws['!cols']   = [{ wch: 14 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 16 }]
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 5 } }]
    XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31))
  })

  XLSX.writeFile(wb, `${user.name.replace(/\s+/g, '_')}_Attendance.xlsx`)
}
