// The MongoDB shell vocabulary the editor and the terminal complete.
export const QUERY_OPERATORS = [
  '$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin', '$and', '$or', '$nor', '$not', '$exists', '$type',
  '$regex', '$options', '$expr', '$elemMatch', '$size', '$all', '$mod', '$text'
]; // prettier-ignore

export const UPDATE_OPERATORS = ['$set', '$unset', '$inc', '$mul', '$min', '$max', '$push', '$pull', '$addToSet', '$pop', '$rename', '$currentDate']; // prettier-ignore

export const STAGES = [
  '$match', '$group', '$project', '$sort', '$limit', '$skip', '$unwind', '$lookup', '$count', '$addFields',
  '$set', '$unset', '$sample', '$facet', '$bucket', '$replaceRoot', '$out', '$merge'
]; // prettier-ignore

export const ACCUMULATORS = ['$sum', '$avg', '$min', '$max', '$first', '$last', '$push', '$addToSet', '$count']; // prettier-ignore

// label, snippet. Only methods the server runs are offered.
export const METHODS: [string, string][] = [
  ['find', 'find({ $1 })'],
  ['findOne', 'findOne({ $1 })'],
  ['countDocuments', 'countDocuments({ $1 })'],
  ['aggregate', 'aggregate([\n\t{ $match: { $1 } }\n])'],
  ['distinct', 'distinct("$1")'],
  ['getIndexes', 'getIndexes()'],
  ['insertOne', 'insertOne({ $1 })'],
  ['insertMany', 'insertMany([\n\t{ $1 }\n])'],
  ['updateOne', 'updateOne({ $1 }, { $set: { } })'],
  ['updateMany', 'updateMany({ $1 }, { $set: { } })'],
  ['replaceOne', 'replaceOne({ $1 }, { })'],
  ['deleteOne', 'deleteOne({ $1 })'],
  ['deleteMany', 'deleteMany({ $1 })'],
  ['createIndex', 'createIndex({ $1: 1 })']
];

export const CHAIN: [string, string][] = [
  ['sort', 'sort({ $1: 1 })'],
  ['limit', 'limit(${1:20})'],
  ['skip', 'skip(${1:0})'],
  ['count', 'count()']
];

export const SHELL = ['show collections', 'show dbs', 'use '];
