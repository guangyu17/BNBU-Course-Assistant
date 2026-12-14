// This function is serialized into the isolated school page on all three clients.
// Only timetable cells are returned; the page, session and forms stay in the browser.
function readTimetablePage(catalog = false) {
  const login = {status:'login'}
  if (location.origin !== 'https://mis.bnbu.edu.cn' ||
      (!catalog && !/^\/mis\/student\/tts\/timetable\.do(?:;jsessionid=[^/]*)?$/i.test(location.pathname)) ||
      document.querySelector('input[type=password]')) return login

  const trim = s => (s || '').normalize('NFKC').trim()
  const key = s => trim(s).toLowerCase().replace(/[\s./:#_-]/g,'')
  const visible = el => el.getClientRects().length && !el.closest('[hidden],[aria-hidden=true]') &&
    el.ownerDocument.defaultView.getComputedStyle(el).visibility !== 'hidden'
  const text = cell => cell ? trim(cell.innerText || cell.textContent) : ''
  const days = ['mon','tue','wed','thu','fri','sat','sun']
  function dayOf(value) {
    const s = key(value)
    const chinese = s.match(/^(?:星期|周|礼拜|週)([一二三四五六日天1-7])/)
    if (chinese) return /\d/.test(chinese[1]) ? +chinese[1]-1 : Math.min('一二三四五六日天'.indexOf(chinese[1]),6)
    if (/^[1-7]$/.test(s)) return +s-1
    return days.findIndex(d=>s.startsWith(d))
  }
  function timeRange(value) {
    const s = trim(value).replace(/[–—~至]/g,'-')
    const hit = s.match(/\b([012]?\d)[:.]?([0-5]\d)\s*(am|pm)?\s*(?:-|to)\s*([012]?\d)[:.]?([0-5]\d)\s*(am|pm)?/i)
    if (!hit) return null
    const fmt = (h,m,ampm) => {
      const hour = ampm ? +h%12 + (ampm.toLowerCase()==='pm'?12:0) : +h
      return String(hour).padStart(2,'0') + ':' + m
    }
    const start = fmt(hit[1],hit[2],hit[3]), end = fmt(hit[4],hit[5],hit[6])
    return start < end && end <= '24:00' ? {start,end} : null
  }

  const details = new Map()
  const grid = new Map()
  function add(courses, code, title, section, teacher, place, day, range) {
    const suffix = title.match(/\(([A-Z]?\d{2,6}[A-Z]?)\)\s*$/i)
    if (suffix && (!section || section===suffix[1])) { section = suffix[1]; title = title.slice(0,suffix.index).trim() }
    if ((!title && !code) || code.length>72 || title.length>180 || section.length>60 || courses.size>=500) return
    const id = (code || title).toLowerCase().replace(/\s+/g,'') + ':' + section.toLowerCase()
    const item = courses.get(id) || {code,title:title||code,section,teacher:teacher.slice(0,90),slots:[]}
    if (range && day>=0 && day<7) {
      const slot = {day,...range,place:place.slice(0,120)}
      if (!item.slots.some(s=>s.day===day && s.start===slot.start && s.end===slot.end && s.place===slot.place)) item.slots.push(slot)
    }
    courses.set(id,item)
  }
  function gridCell(cell,day,range) {
    const raw = text(cell)
    if (!raw || /^(?:-|\/|休息|午休|break|lunch|free)$/i.test(raw)) return
    const lines = raw.split(/\n+/).map(trim).filter(Boolean)
    const code = lines[0].match(/^(?:Course Code[: ]+)?([A-Z]{2,10}[ -]?\d{2,6}[A-Z]?)\b/)?.[1] || ''
    const label = raw.match(/(?:section|class|班次|班号)\s*[:#-]?\s*([A-Z]?\d{1,6}[A-Z]?)/i)
      || raw.match(/\(([A-Z]?\d{2,6}[A-Z]?)\)/i)
      || (code && raw.slice(raw.indexOf(code)+code.length).match(/^\s*[-/ ]\s*([A-Z]?\d{2,6}[A-Z]?)\b/i))
    const room = raw.match(/(?:room|venue|location|教室|上课地点|课室)[: ]+([^\n,;]+)/i)?.[1]
      || raw.match(/\b(?:[A-Z]{1,4}\d{0,2}[-.]\d{2,4}[A-Z]?|[A-Z]\d{3})\b/i)?.[0] || ''
    const title = lines.map(line=>line.replace(code,'').replace(label?.[0] || '','').replace(room,'')
      .replace(/^(?:course(?: name| title| code)?|课程名称|课程代码|课程|课号|教室|room|venue|location|课室)?\s*[:/-]?\s*/i,'').trim())
      .find(line=>line && !timeRange(line) && !/^(?:instructor|teacher|教师|weeks?|第\d+周)/i.test(line)) || code
    if (code || (title && range && !/^\d+$/.test(title))) add(grid,code,title,label?.[1] || '','',room,day,timeRange(raw) || range)
  }
  function matrix(table) {
    const rows = []
    const trs = Array.from(table.rows).filter(visible).slice(0,600)
    for (const [y,tr] of trs.entries()) {
      const row = rows[y] ||= []
      let x=0
      for (const cell of Array.from(tr.cells).filter(visible)) {
        while (row[x]) x++
        if (x>=64) break
        for (let dy=0;dy<Math.min(cell.rowSpan,trs.length-y);dy++) {
          const target = rows[y+dy] ||= []
          for (let dx=0;dx<Math.min(cell.colSpan,64-x);dx++) target[x+dx]=cell
        }
      }
    }
    return rows
  }
  const docs=[document]
  for (const doc of docs) {
    for (const frame of doc.querySelectorAll('iframe,frame')) {
      if (frame.contentDocument?.location.origin===location.origin && visible(frame)) docs.push(frame.contentDocument)
    }
  }
  let term=''
  let empty=false
  for (const doc of docs) {
    const option = doc.querySelector('select[name*="term" i],select[name*="semester" i],select[id*="semester" i]')?.selectedOptions[0]
    if (option) term=text(option).slice(0,80)
    for (const table of Array.from(doc.querySelectorAll('table')).filter(visible)) {
      const rows=matrix(table)
      let columns
      for (const [y,row] of rows.entries()) {
        const cells=row.map(text)
        const headers=cells.map(key)
        const find = re=>headers.findIndex(h=>re.test(h))
        const code=find(/^(?:coursecode|courseno|subjectcode|courseid|课程代码|课程编号|课程号|课号)$/)
        const name=find(/^(?:coursename|coursetitle|subjectname|title|name|课程名称|课程名|科目名称|course)$/)
        const time=find(/^(?:time|daytime|classtime|timeslot|meetingtime|schedule|上课时间|时间|上课时段)$/)
        const day=find(/^(?:day|weekday|dayofweek|星期|周几|上课星期)$/)
        const start=find(/^(?:start|starttime|from|开始时间|上课开始时间)$/)
        if ((name>=0 || code>=0) && (day>=0 || time>=0 || start>=0 || name>=0 && code>=0)) {
          columns={code,name,time,day,start,end:find(/^(?:end|endtime|to|结束时间|下课时间)$/),
            section:find(/^(?:class|classno|section|sectionno|session|group|班级|班次|班号|教学班)$/),
            teacher:find(/^(?:(?:teacher|lecturer|instructor)s?|教师|任课教师|授课教师)$/),
            room:find(/^(?:classroom|room|location|venue|教室|地点|上课地点|课室)$/)}
          continue
        }
        if (columns) {
          const read = field=>cells[columns[field]] || ''
          if (new Set(row).size<2 || /^total|^合计/i.test(cells[0])) continue
          const times=(read('time') || (read('start')+'-'+read('end'))).split(/[\n;]/)
          const days=read('day').split(/[\n;]/), rooms=read('room').split(/[\n;]/)
          for (const [n,part] of times.entries()) {
            const d = dayOf(days[n]||days[0]||part)
            add(details,read('code'),read('name'),read('section'),read('teacher'),rooms[n]||rooms[0],d,timeRange(part))
          }
          continue
        }
        if (catalog) continue
        const axis = cells.map(v=>/^\d+$/.test(v)?-1:dayOf(v))
        const horizontal = axis.filter(d=>d>=0).length>=2
        const transposed = cells.filter(timeRange).length>=2
        if (!horizontal && !transposed) continue
        const track=rows.slice(y+1).map(r=> horizontal ? r.map(text).map(timeRange).find(Boolean) :
          r.map(text).filter(v=>!/^\d+$/.test(v)).map(dayOf).find(d=>d>=0))
        for (let i=y+1;i<rows.length;i++) {
          for (let j=0;j<row.length;j++) {
            const cell=rows[i][j]
            if (!cell || rows[i-1][j]===cell || rows[i][j-1]===cell) continue
            const d = horizontal ? axis[j] : track[i-y-1]
            if (d==null || d<0) continue
            const range=horizontal ? track[i-y-1] : timeRange(cells[j])
            const last=horizontal ? track[i-y-1+cell.rowSpan-1] : timeRange(cells[j+cell.colSpan-1])
            if (range || timeRange(text(cell))) gridCell(cell,d,range && {start:range.start,end:last?.end || range.end})
          }
        }
        break
      }
      if (/暂无课程|未选任何课程|没有已选课程|no (?:courses?|classes) (?:selected|registered|enrolled)/i.test(text(table)) ||
          columns && /^Sections$/i.test(text(table.rows[0].cells[0])) &&
          (rows.length===2 || /no (?:records?|data|sections?)\b/i.test(text(table)))) empty=true
    }
  }
  // MIS renders each meeting twice: individual periods in the week grid
  // and the complete time ranges, names, rooms and codes in Sections.
  const selected = details.size ? details : grid
  if (!selected.size && !empty) return {status:'unrecognized'}
  return { status:'ok', term, courses:Array.from(selected.values()) }
}
module.exports = { readTimetablePage }
