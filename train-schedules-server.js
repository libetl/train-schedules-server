import {createServer} from 'node:http'
import moment from './moment.js'
import haversine from './haversine.js'
import {nearestTo, timetable, asDeparturesData, withGeolocation} from './timetable.js'
import {updateWithoutWrite} from './dump-read-and-write.js'
import {trainPositions} from './tchoo-trains.js'
import {delays} from './navitia-delays.js'

const gtfs = {}
const geoloc = {trainPositions:{}}
const sncfApiDelays = {savedNumbers:{}, stopPoints:{}}

// Sends a JSON response, optionally with extra headers.
const sendJson = (res, body, headers = {}) => {
    res.writeHead(200, {'Content-Type': 'application/json', ...headers})
    res.end(JSON.stringify(body))}

const cors = {'Access-Control-Allow-Origin': '*'}

const workWith = ({res, gtfs, coords, date, time}) => {
    const coordinates = {lat: parseFloat(coords.split(',')[0]), long: parseFloat(coords.split(',')[1])}
    const stopPoints = nearestTo(coordinates, gtfs)
    const stationCoords = stopPoints.length &&
        {lat: parseFloat(stopPoints[0].stop_lat), long: parseFloat(stopPoints[0].stop_lon)}
    const distanceKilometers = stopPoints.length && haversine(coordinates, stationCoords)
    sendJson(res, {departures:
            withGeolocation(stationCoords, asDeparturesData(
                timetable({delays: sncfApiDelays, gtfs, stopPoints, date, time})), geoloc.trainPositions),
        stationName: (stopPoints[0] || {}).stop_name || 'no station nearby', date, time, distanceKilometers}, cors)}

// Route patterns: ':name' segments are captured as params.
const routes = []
const get = (pattern, handler) => routes.push({segments: pattern.split('/').filter(Boolean), handler})

const matchRoute = pathname => {
    const parts = pathname.split('/').filter(Boolean)
    for (const {segments, handler} of routes) {
        if (segments.length !== parts.length) continue
        const params = {}
        const matches = segments.every((segment, i) => segment.startsWith(':')
            ? (params[segment.slice(1)] = decodeURIComponent(parts[i]), true)
            : segment === parts[i])
        if (matches) return {handler, params}}
    return null}

get('/coords/:coords', ({params:{coords}}, res) => workWith(
    {res, gtfs, coords, date: moment().format('YYYYMMDD'), time: moment().format('HH:mm:ss')}))

get('/coords/:coords/date/:date', ({params:{coords, date}}, res) => workWith(
    {res, gtfs, coords, date, time: '03:00:00'}))

get('/coords/:coords/date/:date/time/:time', ({params:{coords, date, time}}, res) => workWith(
    {res, gtfs, coords, date, time}))

get('/update', (options, res) => new Promise(resolve => {
    const freshness = moment().format('YYYY-MM-DDTHH:mm:ss')
    sendJson(res, {status: 'inprogress', newFreshness: freshness})
    resolve()}).then(freshness =>
        updateWithoutWrite(gtfs)
            .then(updatedGtfs => Object.assign(gtfs, updatedGtfs, {freshness}))))

get('/freshness', (options, res) => sendJson(res, {freshness: gtfs.freshness || 'no data read yet',
    links:{update: '/update'}}))

get('/updateGeoloc', (options, res) =>
    trainPositions().then(positions => Object.assign(geoloc, {trainPositions: positions})).then(() => sendJson(res, {status:'ok'})))

get('/updateDelays', (options, res) => {
    sendJson(res, {status:'inprogress'})
    return delays().then(foundDelays => Object.assign(sncfApiDelays, foundDelays))})

get('/delays', (options, res) => sendJson(res, {sncfApiDelays, links:{update:'/updateDelays'}}))

get('/geoloc', (options, res) => sendJson(res, {trainPositions: geoloc.trainPositions, links:{update:'/updateGeoloc'}}))

get('/', (options, res) => sendJson(res, {links:{
        nextDeparturesAndArrivals : '/coords/{lat},{long}',
        schedulesByDayAtStation : '/coords/{lat},{long}/date/{YYYYMMDD}',
        schedulesBetweenDateTimeAndMidnightAtStation :
            '/coords/{lat},{long}/date/{YYYYMMDD}/time/{HH}:{mm}:{ss}'
        /*,update: '/update',
        freshness: '/freshness',
        delays : '/delays',
        updateDelays :
            '/updateDelays',
        geoloc : '/geoloc',
        updateGeoloc :
            '/updateGeoloc'*/}}))

const server = createServer((req, res) => {
    const {pathname} = new URL(req.url, 'http://localhost')
    const route = req.method === 'GET' && matchRoute(pathname)
    if (!route) {
        res.writeHead(404, {'Content-Type': 'text/plain'})
        res.end('Not Found')
        return}
    try {
        Promise.resolve(route.handler({params: route.params}, res)).catch(error => {
            console.error(error)
            if (!res.headersSent) {
                res.writeHead(500, {'Content-Type': 'text/plain'})
                res.end('Internal Server Error')}})
    } catch (error) {
        console.error(error)
        res.writeHead(500, {'Content-Type': 'text/plain'})
        res.end('Internal Server Error')}})

const port = process.env.PORT || 5000
server.listen(port, () => console.log(`Train schedule server on port ${port}`))

updateWithoutWrite(gtfs)
    .then(updatedGtfs => Object.assign(gtfs, updatedGtfs, {freshness: moment().format('YYYY-MM-DDTHH:mm:ss')}))
    .then(() => trainPositions()).then(positions => Object.assign(geoloc, {trainPositions: positions}))
    .then(() => console.log('I am all set (' + process.memoryUsage().rss + ')'))

setInterval(() => trainPositions().then(positions => Object.assign(geoloc, {trainPositions: positions})), 60000)
setInterval(() => delays().then(foundDelays => Object.assign(sncfApiDelays, foundDelays)), 120000)
