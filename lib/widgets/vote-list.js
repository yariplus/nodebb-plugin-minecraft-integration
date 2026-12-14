const { voteServices } = require('../utils')
const { getVotedToday } = require('../votes')

function render (data, callback) {
  data.services = []

  getVotedToday(data.sid, data.uid, (err, voted) => {
    voted = err ? [] : voted

    voteServices.forEach(serviceData => {
      const url = data[`votelink-${serviceData.service}`]
      if (!url || !/^https?:\/\//i.test(url)) return

      data.services.push({
        service: serviceData.service,
        name: serviceData.name,
        url,
        voted: voted.includes(serviceData.service),
      })
    })

    callback(null, data)
  })
}

module.exports = { render }
