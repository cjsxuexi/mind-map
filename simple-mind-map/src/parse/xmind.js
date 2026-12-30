import JSZip from 'jszip'
import { getTextFromHtml } from '../utils/index'
import {
  handleNodeImageToXmind,
  getXmindContentXmlData,
  parseNodeGeneralizationToXmind
} from '../utils/xmind'
import { parseXmindFile, transformXmind, transformOldXmind } from './xmindImport.ts'

// 数据转换为xmind文件
// 直接转换为最新版本的xmind文件 2023.09.11172
const transformToXmind = async (data, name) => {
  const nodeTree = data && data.root ? data.root : data
  const roots = nodeTree
    ? [nodeTree, ...((nodeTree.data && nodeTree.data.freeNodeTrees) || [])]
    : []
  const imageList = []
  const imageMap = nodeTree && nodeTree.data && nodeTree.data.imgMap
  const waitLoadImageList = []
  const sheetList = roots.map((root, index) => {
    const id = 'simpleMindMap_' + Date.now() + '_' + index
    const newTree = {}
    const walk = async (node, newNode, isRoot) => {
      let newData = {
        id: node.data.uid,
        structureClass: 'org.xmind.ui.logic.right',
        title: getTextFromHtml(node.data.text), // 节点文本
        children: {
          attached: []
        }
      }
      // 备注
      if (node.data.note !== undefined) {
        newData.notes = {
          realHTML: {
            content: node.data.note
          },
          plain: {
            content: node.data.note
          }
        }
      }
      // 超链接
      if (node.data.hyperlink !== undefined) {
        newData.href = node.data.hyperlink
      }
      // 标签
      if (node.data.tag !== undefined) {
        newData.labels = (node.data.tag || []).map(item => {
          return typeof item === 'object' && item !== null ? item.text : item
        })
      }
      // 样式
      // 暂时不考虑样式
      if (isRoot) {
        newData.class = 'topic'
        newNode.id = id
        newNode.class = 'sheet'
        newNode.title = index === 0 ? name : `${name} ${index + 1}`
        newNode.extensions = []
        newNode.topicPositioning = 'fixed'
        newNode.topicOverlapping = 'overlap'
        newNode.coreVersion = '2.100.0'
        newNode.rootTopic = newData
      } else {
        Object.keys(newData).forEach(key => {
          newNode[key] = newData[key]
        })
      }
      // Sheet images belong to rootTopic; child images belong to the topic itself.
      handleNodeImageToXmind(
        node,
        isRoot ? newNode.rootTopic : newNode,
        waitLoadImageList,
        imageList,
        imageMap
      )
      // 概要
      const { summary, summaries } = parseNodeGeneralizationToXmind(node)
      if (isRoot) {
        if (summaries.length > 0) {
          newNode.rootTopic.children.summary = summary
          newNode.rootTopic.summaries = summaries
        }
      } else {
        if (summaries.length > 0) {
          newNode.children.summary = summary
          newNode.summaries = summaries
        }
      }
      // 子节点
      if (node.children && node.children.length > 0) {
        node.children.forEach(child => {
          let newChild = {}
          walk(child, newChild)
          newData.children.attached.push(newChild)
        })
      }
    }
    walk(root, newTree, true)
    return { id, tree: newTree }
  })
  await Promise.all(waitLoadImageList)
  const contentData = sheetList.map(item => item.tree)
  // 创建压缩包
  const zip = new JSZip()
  zip.file('content.json', JSON.stringify(contentData))
  zip.file(
    'metadata.json',
    `{"modifier":"","dataStructureVersion":"2","creator":{"name":"mind-map"},"layoutEngineVersion":"3","activeSheetId":"${sheetList[0] ? sheetList[0].id : ''}"}`
  )
  zip.file('content.xml', getXmindContentXmlData())
  const manifestData = {
    'file-entries': {
      'content.json': {},
      'metadata.json': {},
      'Thumbnails/thumbnail.png': {}
    }
  }
  // 图片
  if (imageList.length > 0) {
    imageList.forEach(item => {
      manifestData['file-entries']['resources/' + item.name] = {}
      const img = zip.folder('resources')
      img.file(item.name, item.data, { base64: true })
    })
  }
  zip.file('manifest.json', JSON.stringify(manifestData))
  const zipData = await zip.generateAsync({ type: 'blob' })
  return zipData
}

export default {
  parseXmindFile,
  transformXmind,
  transformOldXmind,
  transformToXmind
}
