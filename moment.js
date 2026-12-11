const moment = function moment(textValue, format) {
  const now = new Date()
  const dateObject = textValue && new Date(textValue)
  // Today at the given time: 'HH:mm' text, or 'HHmmss' text when that format is given.
  const timeOfTheDay = format === 'HHmmss'
    ? /^([0-9]{2})([0-9]{2})([0-9]{2})$/.exec(('' + (textValue ?? '')).trim())
    : /^([0-9]{1,2}):([0-9]{1,2})$/.exec(('' + (textValue ?? '')).trim())
  const onlyTime = timeOfTheDay && now
  if (onlyTime) onlyTime.setHours(parseInt(timeOfTheDay[1]), parseInt(timeOfTheDay[2]), parseInt(timeOfTheDay[3] ?? '0'), 0)
  const date = !textValue ? now :
    onlyTime ? onlyTime :
    !isNaN(textValue) ? dateObject :
      !(textValue ).trim() ? now :
        onlyTime ? onlyTime : dateObject
  return {
    date,
    humanizedDiff: '',
    diffDays: 0,
    diffHours: 0,
    diffMinutes: 0,
    add: function (quantity, unit) {
      const oneDay = 24 * 60 * 60 * 1000
      if (unit === 'day' || unit === 'days')
        this.date = new Date(this.date.getTime() + quantity * oneDay)
      return this
    },

    utcOffset: function (offset) {
      const oneHour = 60 * 60 * 1000
      const oneMinute = 60 * 60 * 1000
      if (!isNaN(offset)) {
        return this
      }
      const offsetText = (offset || "").toString()
      const regex = /^([+-]?)([0-9]{1,2})(?::([0-9]{1,2}))?$/
      const match = regex.exec(offsetText)
      if (!match) return this
      const sign = match[1] === "-" ? -1 : 1
      const hours = parseInt(match[2])
      const minutes = !match[3] ? 0 : parseInt(match[3])
      this.date = new Date(this.date.getTime() + sign * hours * oneHour
        + minutes * oneMinute)

      return this
    },

    toObject: function () {
      return {
        year: this.date.getFullYear(), month: this.date.getMonth() + 1, day: this.date.getDay(),
        hours: this.date.getHours(), minutes: this.date.getMinutes(), seconds: this.date.getSeconds()
      }
    },

    format: function (format) {
      const table = format.split(/(HH|mm|ss|LT|DD|Y{2,4}|ddd|M{2,3}|.*?)/)
            .filter(Boolean)
      return table.map(
        (token, i) => {
          switch (token.trim()) {
            case '': return ''
            case 'HH': return ('' + this.date.getHours()).padStart(2, '0')
            case 'mm': return ('' + this.date.getMinutes()).padStart(2, '0')
            case 'ss': return ('' + this.date.getSeconds()).padStart(2, '0')
            case 'LT': return `${('' + this.date.getHours()).padStart(2, '0')}:${('' + this.date.getMinutes()).padStart(2, '0')}`
            case 'DD': return ('' + this.date.getDate()).padStart(2, '0')
            case 'YYYY': return this.date.getFullYear()
            case 'ddd': switch (this.date.getDay()) {
              case 0: return 'Sun'
              case 1: return 'Mon'
              case 2: return 'Tue'
              case 3: return 'Wed'
              case 4: return 'Thu'
              case 5: return 'Fri'
              case 6: return 'Sat'
              default: return ""
            }
            case 'MM': return ('' + (this.date.getMonth() + 1)).padStart(2, '0')
            case 'MMM': switch (this.date.getMonth()) {
              case 0: return 'Jan'
              case 1: return 'Feb'
              case 2: return 'Mar'
              case 3: return 'Apr'
              case 4: return 'May'
              case 5: return 'Jun'
              case 6: return 'Jul'
              case 7: return 'Aug'
              case 8: return 'Sep'
              case 9: return 'Oct'
              case 10: return 'Nov'
              case 11: return 'Dec'
              default: return ""
            }
            default: return token;
          }
        }
      ).join('')
    },

    diff: function (otherMoment, unit) {
      if (!otherMoment || !otherMoment.date) return ""
      const oDate = otherMoment.date;
      const diff = this.date.getTime() - oDate.getTime()
      this.diffDays = Math.floor(diff / 86400000)
      this.diffHours = Math.floor((diff - this.diffDays * 86400000) / 3600000)
      this.diffMinutes = (diff - this.diffDays * 86400000 - this.diffHours * 3600000) / 60000
      this.humanizedDiff = `${this.diffDays > 0 ? this.diffDays + ' days' : ''}${
        this.diffDays > 0 && this.diffHours > 0 ? ' ' : ''}${
        this.diffHours > 0 ? this.diffHours + ' hours' : ''}${this.diffHours > 0 && this.diffMinutes > 0 ? ' ' : ''}${
        this.diffMinutes > 0 ? this.diffMinutes + ' minutes' : ''}`;
      return unit === 'day' || unit === 'days' ? this.diffDays : this
    },

    humanize: function () {
      return this.humanizedDiff
    }
  }
}

const momentModule = Object.assign(moment, {
  duration: function (thisMoment) {
    return thisMoment
  }
})

export default momentModule