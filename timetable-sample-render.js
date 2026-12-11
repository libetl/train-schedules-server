import gtfs from './savedGtfs.dump.json'
import moment from './moment.js'
import {trainPositions} from './tchoo-trains.js'
import {delays} from './navitia-delays.js'
import {timetable, withGeolocation, asDeparturesData, nearestTo} from './timetable.js'

const coords = {lat: parseFloat(process.argv[2]), long: parseFloat(process.argv[3])}
const withMapsUpdate = process.argv[4]
const withDelays = process.argv[5]
const stopPoints = nearestTo(coords, gtfs)
const stationCoords = {lat: parseFloat(stopPoints[0].stop_lat), long: parseFloat(stopPoints[0].stop_lon)}
const datetime = moment()
const date = datetime.format('YYYYMMDD')
const time = '03:00:00'

Promise.all([
    withMapsUpdate ? trainPositions() : Promise.resolve({}),
    withDelays ? delays() : Promise.resolve({stopPoints:{}, savedNumbers:{}})
    ]).then(([positions, delays]) =>
        console.log(JSON.stringify(
            withGeolocation(stationCoords,
                asDeparturesData(timetable({gtfs, stopPoints, date, time, delays})), positions), null, 2)))
