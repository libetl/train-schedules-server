import fs from 'node:fs'
import moment from './moment.js'
import sources from './sources.js'
import readDumps from './read-dumps.js'

export const updateWithoutWrite = (gtfs, sourcesOverride = sources) => readDumps(sourcesOverride)
    .then(updatedGtfs => Object.assign(gtfs, updatedGtfs, {freshness: moment().format('YYYY-MM-DDTHH:mm:ss')}))

export const update = (gtfs, sourcesOverride) => updateWithoutWrite(gtfs, sourcesOverride)
    .then((resolve) => fs.writeFile('./savedGtfs.dump.inprogress', JSON.stringify(gtfs), () => resolve()))
    .then(() => new Promise(resolve => fs.rename('./savedGtfs.dump.inprogress', './savedGtfs.dump.json', resolve)))

export const wakeUpDumpIfNecessary = dump => dump.agency ? Promise.resolve({}) : new Promise(resolve =>
    fs.stat('./savedGtfs.dump.json', (err => console.log(err) && err ? resolve({}) :
        fs.readFile('./savedGtfs.dump.json', (_, data) => resolve(Object.assign(dump, JSON.parse(data)))))))
