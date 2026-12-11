import moment from './moment.js'
import capitalize from './capitalize.js'
import {distance} from './distance.js'
import haversine from './haversine.js'

const computeDayOfWeek = (y, m, d) => {
    const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
    const y1 = m < 3 ? y - 1 : y
    return days[(y1 + Math.trunc(y1/4) - Math.trunc(y1/100) + Math.trunc(y1/400) + t [m - 1] + d) % 7]
}

// GTFS rule: a calendar_dates exception wins (1 = added, 2 = removed);
// otherwise the service must be in its calendar range and run on that day of week.
const runsOn = ({service, exception, date, dayOfWeek}) => exception ? exception.exception_type === '1' :
    !!service && service.start_date.localeCompare(date) <= 0 && service.end_date.localeCompare(date) >= 0 &&
        service[dayOfWeek] === '1'

export const nearestTo =({lat, long}, gtfs) => {
    const candidates = ((gtfs
        .stops_by_lat_long||[])[('' + Math.trunc(lat * 100)).padStart(5) + ',' + ('' + Math.trunc(long * 100)).padStart(5)]||[])
        .filter(station => station.parent_station)
    const closestStation = candidates.reduce((a, b) =>
            distance([long, lat], [a.stop_lon, a.stop_lat]) < distance([long, lat], [b.stop_lon, b.stop_lat]) ? a : b,
        candidates[0])
    const firstCandidates = candidates.filter(station =>
        station.stop_lon === closestStation.stop_lon && station.stop_lat === closestStation.stop_lat)
    const parents = candidates.map(station => station.parent_station ? gtfs.stops[station.parent_station] : null)
        .filter(station => station)
    return firstCandidates.concat(parents)
}

// The operating day runs from END_OF_SERVICE_HOUR to END_OF_SERVICE_HOUR the next morning.
// GTFS times are relative to the start of their service day and may exceed 24:00:00.
const END_OF_SERVICE_HOUR = 3
const SECONDS_PER_DAY = 24 * 3600
const END_OF_SERVICE_SECONDS = SECONDS_PER_DAY + END_OF_SERVICE_HOUR * 3600

const toSeconds = hhmmss => {
    const [hours = 0, minutes = 0, seconds = 0] = hhmmss.split(':').map(Number)
    return hours * 3600 + minutes * 60 + seconds
}

const pad = value => ('' + value).padStart(2, '0')

const shiftDate = (yyyymmdd, days) => {
    const shifted = new Date(Date.UTC(parseInt(yyyymmdd.substring(0, 4)), parseInt(yyyymmdd.substring(4, 6)) - 1,
        parseInt(yyyymmdd.substring(6, 8)) + days))
    return `${shifted.getUTCFullYear()}${pad(shifted.getUTCMonth() + 1)}${pad(shifted.getUTCDate())}`
}

// Navitia-like 'YYYYMMDDTHHmmss' calendar date time of a time relative to a service day.
const toDateTime = (serviceDate, secondsFromServiceStart) => {
    const days = Math.floor(secondsFromServiceStart / SECONDS_PER_DAY)
    const seconds = secondsFromServiceStart - days * SECONDS_PER_DAY
    return `${shiftDate(serviceDate, days)}T${pad(Math.floor(seconds / 3600))}${pad(Math.floor(seconds / 60) % 60)}${pad(seconds % 60)}`
}

// Every stop time of the stop points whose service runs on serviceDate, with no time filter.
const stopTimesOfServiceDay = ({gtfs, stopPoints, serviceDate, delays}) => {
    const dayOfWeek = computeDayOfWeek(parseInt(serviceDate.substring(0, 4)),
        parseInt(serviceDate.substring(4, 6)), parseInt(serviceDate.substring(6, 8)))
    return stopPoints.flatMap(stopPoint => (gtfs.stop_times_by_stop_id[stopPoint.stop_id]||[])
        .map(stopTime => Object.assign({stopTime}, {stopId: stopPoint.stop_id, trip:gtfs.trips[stopTime.trip_id]}))
        .map(stopTimeTrip => Object.assign(stopTimeTrip, {savedNumber: (stopTimeTrip.trip.trip_id||'').startsWith('DUASN') ?
            parseInt(stopTimeTrip.trip.trip_id.match(/^DUASN([0-9]+)/)[1]) :
            isNaN(stopTimeTrip.trip.trip_headsign) ? stopTimeTrip.trip.trip_id :
                parseInt(stopTimeTrip.trip.trip_headsign)}))
        .map(stopTimeTrip => Object.assign(stopTimeTrip, {route:gtfs.routes[stopTimeTrip.trip.route_id]}))
        .map(stopTimeTripRoute=> Object.assign(stopTimeTripRoute, {agency:gtfs.agency?.[stopTimeTripRoute.route.agency_id] ?? {}}))
        .map(stopTimeTripRouteAgency => Object.assign(stopTimeTripRouteAgency, {service:gtfs.calendar?.[stopTimeTripRouteAgency.trip.service_id]}))
        .map(stopTimeTripRouteAgencyService => Object.assign(stopTimeTripRouteAgencyService,
            {date:(gtfs.calendar_dates[serviceDate]||[])[stopTimeTripRouteAgencyService.trip.service_id]}))
        .map(stopTimeTripRouteAgencyServiceDate => Object.assign(stopTimeTripRouteAgencyServiceDate,
            {delays1: delays.stopPoints[
                `${stopPoint.stop_id.replace(/StopPoint/, 'stop_point').replace(/:OCE/, ':OCE:SP:').replace(/\s/, '')}-${
                    stopTimeTripRouteAgencyServiceDate.savedNumber}`]}))
        .map(stopTimeTripRouteAgencyServiceDate => Object.assign(stopTimeTripRouteAgencyServiceDate,
            {delays2: delays.savedNumbers[stopTimeTripRouteAgencyServiceDate.savedNumber]}))
        .map(row => Object.assign(row, {stops:gtfs.stop_times_by_trip_id[row.stopTime.trip_id].map(stopTime =>
                Object.assign({stopTime}, {stop: gtfs.stops[stopTime.stop_id]}))}))
        .filter(row => runsOn({service: row.service, exception: row.date, date: serviceDate, dayOfWeek})))
}

// Departures from (date, time) until the end of the operating day, sorted by departure time.
// date is 'YYYYMMDD' and time 'HH:mm:ss' on the calendar: before END_OF_SERVICE_HOUR they belong
// to the previous service day. Night trains still running from the day before are included.
export const timetable = ({gtfs, coordinates, stopPoints = nearestTo(coordinates, gtfs), date, time = '00:00:00',
                    delays = {stopPoints:{}, savedNumbers:{}}}) => {
    const requestedSeconds = toSeconds(time)
    const beforeEndOfService = requestedSeconds < END_OF_SERVICE_HOUR * 3600
    const serviceDate = beforeEndOfService ? shiftDate(date, -1) : date
    const start = beforeEndOfService ? requestedSeconds + SECONDS_PER_DAY : requestedSeconds
    return [{serviceDate, offset: 0}, {serviceDate: shiftDate(serviceDate, -1), offset: -SECONDS_PER_DAY}]
        .flatMap(({serviceDate: tripServiceDate, offset}) =>
            stopTimesOfServiceDay({gtfs, stopPoints, serviceDate: tripServiceDate, delays})
                .map(row => Object.assign(row, {secondsFromServiceStart: toSeconds(row.stopTime.departure_time) + offset})))
        .filter(({secondsFromServiceStart}) => secondsFromServiceStart >= start && secondsFromServiceStart < END_OF_SERVICE_SECONDS)
        .map(row => Object.assign(row, {departureDateTime: toDateTime(serviceDate, row.secondsFromServiceStart)}))
        .sort((row1, row2) => row1.secondsFromServiceStart - row2.secondsFromServiceStart)
}

export const asDeparturesData = gtfsResult => gtfsResult.map(gtfsDeparture => ({
    savedNumber: gtfsDeparture.savedNumber,
    stop_date_time: {
        base_departure_date_time: gtfsDeparture.departureDateTime,
    },
    dataToDisplay: {
        mode: gtfsDeparture.agency.agency_name.startsWith('RER') ? 'RER' :
            gtfsDeparture.agency.agency_name.startsWith('La Verrière - La Défense') ? 'Transilien' :
            gtfsDeparture.agency.agency_name.startsWith('Paris') ? 'Transilien' : gtfsDeparture.agency.agency_name,
        name: gtfsDeparture.route.route_short_name,
        number: gtfsDeparture.trip.trip_headsign,
        status: (gtfsDeparture.delays1 || gtfsDeparture.delays2) &&
            (gtfsDeparture.delays1 || gtfsDeparture.delays2).data.severity.effect === 'NO_SERVICE' ? 'supprimé' :
            (gtfsDeparture.delays1 || gtfsDeparture.delays2) &&
            (gtfsDeparture.delays1 || gtfsDeparture.delays2).data.severity.effect === 'SIGNIFICANT_DELAYS' ? 'retardé' : '',
        delay: gtfsDeparture.delays1 && gtfsDeparture.delays1.data.severity.effect === 'SIGNIFICANT_DELAYS' ?
                moment(gtfsDeparture.delays1.timetableChange.amended_departure_time, 'HHmmss').format('HH:mm') : '',
        direction: capitalize(gtfsDeparture.stops.slice(-1)[0].stop.stop_name).replace(/^Gare De /, ''),
        time: `${('' + (parseInt(gtfsDeparture.stopTime.departure_time.split(':')[0]) % 24)).padStart(2, '0')}:${gtfsDeparture.stopTime.departure_time.split(':')[1]}`,
        stops: gtfsDeparture.stops.map(stopData => capitalize(stopData.stop.stop_name).replace(/^Gare De /, ''))}}))

export const withGeolocation = (stationCoords, departures, trainPositions) =>
    departures.map(departure =>  Object.assign(departure,
        {dataToDisplay: Object.assign(departure.dataToDisplay,
                {distance: trainPositions[departure.savedNumber] &&
                    `< ${Math.ceil(haversine(stationCoords, trainPositions[departure.savedNumber]))} km`})}))
