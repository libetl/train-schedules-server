import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import moment from './moment.js'
import { zipEntries, entryStream } from './unzip.js'
const retentionDays = 2

const keys = {
    agency: ['agency_id'],
    stops: ['stop_id'],
    calendar: ['service_id'],
    calendar_dates: ['date', 'service_id'],
    routes: ['route_id'],
    trips: ['trip_id']
}

const filteredProperties = {
    agency: ['agency_id', 'agency_name', 'agency_timezone'],
    calendar: ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
    calendar_dates: ['service_id', 'date', 'exception_type'],
    routes: ['agency_id', 'route_id', 'route_long_name', 'route_short_name', 'text'],
    stops: ['stop_id', 'stop_lat', 'stop_lon', 'stop_name', 'parent_station'],
    stop_times: ['arrival_time', 'departure_time', 'stop_id', 'stop_sequence', 'trip_id'],
    transfers: ['from_stop_id', 'to_stop_id', 'transfer_type', 'min_transfer_time'],
    trips: ['route_id', 'service_id', 'trip_id', 'trip_headsign', 'trip_short_name', 'direction_id'],
    comments: [],
    comment_links: [],
    commercial_modes: [],
    fare_attributes: [],
    fare_rules: [],
    lines: [],
    networks: [],
    physical_modes: [],
    shapes: [],
    frequencies: [],
    feed_info: []
}

const indexInLatLong = (acc, value, {lat = value.stop_lat, long = value.stop_lon}) => {
    const index = ('' + Math.trunc(lat * 100)).padStart(5) + ',' + ('' + Math.trunc(long * 100)).padStart(5)
    const previousValue = acc[index]
    return Object.assign(acc, previousValue ? {[index]: previousValue.concat(value)} : {[index]: [value]})
}

const nestData = (result, tableName, primaryKeyId, newValue) => {
    let parentTable = result[tableName]
    let table = result[tableName]
    let savedKey = primaryKeyId
    for (let key of primaryKeyId || []) {
        savedKey = key
        parentTable = table
        const newEntry = {[newValue[key]]: []}
        if (key !== primaryKeyId[primaryKeyId.length - 1]) parentTable.push(newEntry)
        table = Object.values(newEntry)[0]
    }
    return parentTable.push(savedKey ? {[newValue[savedKey]]: newValue} : newValue)
}

const reduceArrays = entry => ({[entry[0]]: entry[1].reduce((acc, value) => {
        if (Object.entries(value).length === 0){
            return {}
        }
        const propertyName = Object.entries(value)[0][0]
        const propertyValue = Object.entries(value)[0][1]

        if (Array.isArray(propertyValue) && Object.keys(propertyValue[0]).length === 1) {
            const smallerEntry = Object.entries(propertyValue[0])[0]
            return Object.assign(acc, {[propertyName]: Object.assign(acc[propertyName] || {},
                    reduceArrays([smallerEntry[0], [smallerEntry[1]]]))})
        }

        if(typeof propertyValue === 'string') {
            return Object.assign(acc, value)
        }

        return Object.assign(acc, {[propertyName]:
                acc[propertyName] && acc[propertyName].length ? acc[propertyName].concat(propertyValue) :
                    acc[propertyName] ? [acc[propertyName], propertyValue] :
                        propertyValue})}, {})})

const fetchBuffer = url => url.startsWith('http')
    ? fetch(url).then(response => {
        if (!response.ok) throw new Error(`Download failed for ${url}: HTTP ${response.status}`)
        return response.arrayBuffer()
    }).then(arrayBuffer => Buffer.from(arrayBuffer))
    : readFile(url)

// Parses every GTFS table of the archive. The first line of each file is its header,
// stored under result[fileName]; rows are nested under result[tableName].
const readTables = async (buffer, neverAfter) => {
    const result = {}
    for (const entry of zipEntries(buffer)) {
        const tableName = entry.fileName.replace('.txt', '')
        if (!filteredProperties[tableName]) continue
        const lines = createInterface({input: entryStream(buffer, entry), crlfDelay: Infinity})
        for await (const line of lines) {
            if (!line) continue
            const splitData = line.replace(/^\uFEFF/, '').split(',').map(cell => cell.replace(/^['"](.*)['"]/, '$1'))
            const header = result[entry.fileName]
            if (!header) {
                Object.assign(result, {[entry.fileName]: splitData}, {[tableName]: []})
                continue
            }
            if (tableName === 'calendar_dates' && neverAfter.localeCompare(splitData[header.indexOf('date')]) < 0) continue
            const newValue = header.map((label, i) => ({[label]: splitData[i]}))
                .reduce((acc, value) => filteredProperties[tableName].includes(Object.keys(value)[0]) ?
                    Object.assign(acc, value) : acc, {})
            nestData(result, tableName, keys[tableName], newValue)
        }
    }
    return result
}

const urlToDataStructure = url => {
    const neverAfter = moment().add(retentionDays, 'days').format('YYYYMMDD')
    return fetchBuffer(url)
        .then(buffer => readTables(buffer, neverAfter))
        .then(data => Object.entries(data).reduce((acc, value) => Object.assign(acc, value[0].endsWith('.txt') ? {} :
            !keys[value[0]] ? {[value[0]]:value[1]} :
                reduceArrays(value)), {}))
        .then(data => Object.assign(data,
            {stop_times_by_stop_id: data.stop_times.reduce((acc, stopTime) =>
                    Object.assign(acc, {[stopTime.stop_id]:(acc[stopTime.stop_id]||[]).concat(stopTime)}), {}),
                stop_times_by_trip_id: data.stop_times.reduce((acc, stopTime) =>
                    Object.assign(acc, {[stopTime.trip_id]:(acc[stopTime.trip_id]||[]).concat(stopTime)}), {})}))
        .then(data => Object.assign(data,
            {stops_by_lat_long: Object.values(data.stops).reduce((acc, value) =>
                    indexInLatLong(
                        indexInLatLong(
                            indexInLatLong(
                                indexInLatLong(
                                    indexInLatLong(acc, value, {lat: parseFloat(value.stop_lat), long: parseFloat(value.stop_lon)})
                                    , value, {lat: parseFloat(value.stop_lat) + 0.01, long: parseFloat(value.stop_lon)})
                                , value, {lat: parseFloat(value.stop_lat), long: parseFloat(value.stop_lon) + 0.01})
                            , value, {lat: parseFloat(value.stop_lat) - 0.01, long: parseFloat(value.stop_lon)})
                        , value, {lat: parseFloat(value.stop_lat), long: parseFloat(value.stop_lon) - 0.01}), {})}))
}


const mergeDatasets = datasets => datasets.reduce((result, dataset) =>
    Object.keys(dataset).map(file => !result[file] ? {[file]: dataset[file]} :
        Array.isArray(dataset[file]) ? {[file]: result[file].concat(dataset[file])} :
            {[file]: Object.assign(result[file], dataset[file])}).reduce((acc, value) => Object.assign({}, acc, value)), {})

export default zips => Promise.all(zips.map(urlToDataStructure)).then(mergeDatasets)
